import React from 'react'
import { ArrowLeft } from 'lucide-react'
import bannerArt from '../../assets/ruknMeet/banner.webp'

/**
 * The navy band that opens every IHTHISABI page.
 *
 *  - title      page name; from lg: only, because the app bar names the page below that
 *  - subtitle   one line under the title (text or nodes)
 *  - back       { label, onClick } for pages reached from a list
 *  - tabs       [{ key, label, icon, count, dot, active, onSelect }]
 *  - actions    buttons on the right; style them with `ih-band-btn` / `ih-band-btn-quiet`
 *  - aside      free content on the right, before the actions
 *  - onPhone    'tabs' (default) keeps just the tabs on a phone, and no band at
 *               all without them; 'actions' also keeps the actions, under the tabs;
 *               'all' keeps everything but the title; 'title' keeps everything, for
 *               pages about one record, which the app bar cannot name
 */
const PageHeader = ({ title, subtitle, back, tabs, tabsLabel, actions, aside, onPhone = 'tabs' }) => {
  const hasTabs = tabs?.length > 0
  const titleOnPhone = onPhone === 'title'
  const introOnPhone = titleOnPhone || onPhone === 'all'
  const actionsOnPhone = onPhone === 'actions' && Boolean(actions)

  return (
    <header
      data-ih-band
      className={`relative mb-3 overflow-hidden rounded-2xl bg-[#02075D] text-white lg:mb-4 ${
        hasTabs || introOnPhone || actionsOnPhone ? '' : 'hidden sm:block'
      }`}
    >
      <img src={bannerArt} alt="" aria-hidden="true"
        className="absolute inset-y-0 right-0 h-full w-full object-cover object-[50%_80%] opacity-70 [mask-image:linear-gradient(to_right,transparent_10%,#000_75%)] sm:w-[620px] sm:opacity-100" />

      <div className={`relative flex flex-col lg:px-6 lg:py-4 ${introOnPhone ? 'p-3 sm:p-4' : 'p-2 sm:p-4'}`}>
        <div className={`items-center justify-between gap-4 ${
          introOnPhone ? 'flex max-sm:flex-wrap' : actionsOnPhone ? `flex max-sm:order-2 ${hasTabs ? 'max-sm:mt-2' : ''}` : 'hidden sm:flex'
        }`}>
          <div className={actionsOnPhone ? 'hidden min-w-0 sm:block' : 'min-w-0'}>
            {back && (
              <button type="button" onClick={back.onClick}
                className="-my-1 inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-white/80 transition-colors hover:text-white sm:min-h-[32px] sm:text-sm">
                <ArrowLeft className="h-4 w-4" /> {back.label}
              </button>
            )}
            <h1 className={`font-bold leading-tight tracking-tight [overflow-wrap:anywhere] lg:block lg:text-2xl xl:text-[28px] ${
              titleOnPhone ? 'text-lg' : 'hidden'
            }`}>
              {title}
            </h1>
            {subtitle && <div className="text-xs leading-snug text-white/80 sm:text-sm lg:mt-1">{subtitle}</div>}
          </div>
          {(aside || actions) && (
            <div className={`flex shrink-0 flex-wrap items-center justify-end gap-2 ${actionsOnPhone ? 'max-sm:w-full max-sm:[&>button]:flex-1' : ''}`}>
              {aside}
              {actions}
            </div>
          )}
        </div>

        {hasTabs && (
          <div role="tablist" aria-label={tabsLabel || title}
            className={`ih-band-tabs ${introOnPhone ? 'mt-3' : 'sm:mt-3'}`}>
            {tabs.map(({ key, label, icon, count, dot, active, onSelect }) => (
              <button key={key} type="button" role="tab" aria-selected={active} onClick={onSelect}
                className={`ih-band-tab ${active ? 'ih-band-tab-active' : ''}`}>
                {icon && React.createElement(icon, { className: 'h-4 w-4 shrink-0' })}
                {label}
                {dot && <span className="h-1.5 w-1.5 rounded-full bg-[#F3D19C]" aria-hidden="true" />}
                {count != null && <span className="font-medium tabular-nums opacity-70">{count}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  )
}

export default PageHeader
