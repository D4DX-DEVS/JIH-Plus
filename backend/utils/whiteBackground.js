const path = require('path');
const ort = require('onnxruntime-node');
const sharp = require('sharp');

// Replaces a photo's background with plain white, so every profile photo looks
// the same. Runs on this server: MODNet portrait matting (Apache-2.0,
// https://github.com/ZHKKKe/MODNet), ONNX file from
// https://huggingface.co/Xenova/modnet (onnx/model.onnx).
const MODEL_PATH = path.join(__dirname, '..', 'assets', 'modnet.onnx');
const MODEL_SIDE = 512;

// With onnxruntime's defaults the CPU memory arena keeps ~200 MB after the first
// photo and never hands it back (the server sat at 99% of 1 GB). Without the
// arena that memory is freed after each run; one thread is all the 1 vCPU
// server has anyway.
const SESSION_OPTIONS = {
  enableCpuMemArena: false,
  enableMemPattern: false,
  executionMode: 'sequential',
  intraOpNumThreads: 1,
  interOpNumThreads: 1
};

let session = null;
const loadModel = () => {
  if (!session) {
    session = ort.InferenceSession.create(MODEL_PATH, SESSION_OPTIONS).catch((error) => {
      session = null;
      throw error;
    });
  }
  return session;
};

// How much of each pixel is the person (0-255), at the photo's own size.
const personMatte = async ({ data, width, height, channels }) => {
  const { data: rgb } = await sharp(data, { raw: { width, height, channels } })
    .resize(MODEL_SIDE, MODEL_SIDE)
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  const plane = MODEL_SIDE * MODEL_SIDE;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    input[i] = rgb[i * 3] / 127.5 - 1;
    input[plane + i] = rgb[i * 3 + 1] / 127.5 - 1;
    input[2 * plane + i] = rgb[i * 3 + 2] / 127.5 - 1;
  }

  const model = await loadModel();
  const { output } = await model.run({
    input: new ort.Tensor('float32', input, [1, 3, MODEL_SIDE, MODEL_SIDE])
  });

  const matte = Buffer.alloc(plane);
  for (let i = 0; i < plane; i += 1) matte[i] = Math.round(Math.min(1, Math.max(0, output.data[i])) * 255);
  return sharp(matte, { raw: { width: MODEL_SIDE, height: MODEL_SIDE, channels: 1 } })
    .resize(width, height)
    .extractChannel(0) // sharp would otherwise hand back 3 channels
    .raw()
    .toBuffer();
};

const putOnWhite = async (image) => {
  const { data, width, height, channels } = image;
  const matte = await personMatte(image);
  const out = Buffer.alloc(data.length);
  let kept = 0;
  for (let i = 0; i < width * height; i += 1) {
    const keep = matte[i] / 255;
    kept += keep;
    for (let c = 0; c < channels; c += 1) {
      const at = i * channels + c;
      out[at] = Math.round(data[at] * keep + 255 * (1 - keep));
    }
  }
  return { data: out, width, height, channels, personShare: kept / (width * height) };
};

// One photo at a time: a burst of uploads waits its turn instead of
// multiplying CPU and memory use.
let queue = Promise.resolve();

// image: raw pixels { data, width, height, channels } with no alpha channel.
// Resolves to the same shape with the background turned white, plus
// personShare: how much of the frame (0-1) was kept as the person.
const whiteBackground = (image) => {
  const run = queue.then(() => putOnWhite(image));
  queue = run.catch(() => {});
  return run;
};

module.exports = { whiteBackground };
