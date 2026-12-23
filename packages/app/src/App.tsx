import {
  formatMessage,
  SUPPORTED_LOCALES,
  type LocaleCode,
  type MessageParams,
} from '@braceglass/core';
import { useEffect, useRef, useState } from 'preact/hooks';
import { CATALOGS } from './catalogs';
import { APP_VERSION, SOURCE_URL } from './constants';

export interface AppProps {
  readonly initialLocale: LocaleCode;
}

export function App({ initialLocale }: AppProps) {
  const [locale, setLocale] = useState<LocaleCode>(initialLocale);
  const aboutRef = useRef<HTMLDialogElement>(null);

  const t = (key: string, params?: MessageParams): string =>
    formatMessage(CATALOGS[locale], key, params, CATALOGS.en);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = t('app.title');
  }, [locale]);

  return (
    <div class="workbench">
      <header class="titlebar">
        <span class="titlebar-name">{t('app.title')}</span>
        <div class="titlebar-tools">
          <label class="field">
            <span>{t('toolbar.language')}</span>
            <select
              value={locale}
              onChange={(event) => setLocale(event.currentTarget.value as LocaleCode)}
            >
              {SUPPORTED_LOCALES.map((code) => (
                <option key={code} value={code}>
                  {t(`language.${code}`)}
                </option>
              ))}
            </select>
          </label>
          <button type="button" onClick={() => aboutRef.current?.showModal()}>
            {t('toolbar.about')}
          </button>
        </div>
      </header>

      <main class="workspace">
        <p class="empty-state">{t('workspace.empty')}</p>
      </main>

      <footer class="statusbar">
        <span>{t('status.localOnly')}</span>
        <span>{t('status.version', { version: APP_VERSION })}</span>
      </footer>

      <dialog ref={aboutRef} class="about" aria-labelledby="about-title">
        <h2 id="about-title">{t('about.title')}</h2>
        <p>{t('about.description')}</p>
        <dl>
          <dt>{t('about.versionLabel')}</dt>
          <dd>{APP_VERSION}</dd>
          <dt>{t('about.licenseLabel')}</dt>
          <dd>{t('about.license')}</dd>
          <dt>{t('about.privacyLabel')}</dt>
          <dd>{t('about.privacy')}</dd>
        </dl>
        <p>
          <a href="./THIRD_PARTY_NOTICES.md">{t('about.notices')}</a>
          {' · '}
          <a href={SOURCE_URL} rel="noopener noreferrer" target="_blank">
            {t('about.source')}
          </a>
        </p>
        <form method="dialog">
          <button type="submit">{t('about.close')}</button>
        </form>
      </dialog>
    </div>
  );
}
