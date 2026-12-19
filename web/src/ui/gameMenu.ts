import { getLocale, t } from '../i18n/index.ts';
import { ti } from './icons.ts';

export type MenuState = 'title' | 'paused' | 'online' | 'finished' | 'leave';

export function gameMenuHtml(state: MenuState): string {
  const title = state === 'title';
  const heading = title ? t('app.title') : state === 'paused' ? t('status.paused')
    : state === 'leave' ? t('menu.confirm') : t('menu.label');
  return `<section class="flight-menu ${title ? 'flight-title' : ''}">
    <div class="flight-options">
      <h2 id="menu-heading">${heading}</h2>
      <p id="recording-error" role="alert" hidden></p>
      ${title ? `
        <button data-menu="wasm">${ti('navigation', { size: 21 })}${t('kernel.mode_local')}</button>
        <button data-menu="remote">${ti('server', { size: 21 })}${t('kernel.mode_remote')}</button>
        <button data-menu="recording" title="${t('kernel.recording_hint')}">${ti('player-play', { size: 21 })}${t('kernel.open_recording')}</button>
      ` : state === 'leave' ? `
        <p>${t('menu.warning')}</p>
        <button data-menu="back">${t('kernel.cancel')}</button>
        <button data-menu="quit">${t('menu.leave')}</button>
      ` : `
        ${state === 'online' ? `<p>${t('menu.live')}</p>` : ''}
        <button data-menu="return">${ti('player-play', { size: 21 })}${t('menu.return')}</button>
        <button data-menu="leave">${ti('home-2', { size: 21 })}${t('menu.leave')}</button>
      `}
      ${state === 'leave' ? '' : `<button data-menu="language">${ti('message-language', { size: 17 })}${getLocale() === 'en' ? '简体中文' : 'English'}</button>`}
    </div>
  </section>`;
}
