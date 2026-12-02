// Capy, explained where a Captain first needs it: what Capy is and that only Captains need it, then the two steps to
// connect it. Step one opens Capy's Settings → API, the one page where keys are made (capyLinks.ts); step two takes the
// key, which the backend checks with Capy before saving it sealed (agents:connectCapy), and says why when Capy won't take it.
// The starter Captain in Agents draws all of it; Settings → Agents draws the explanation and step one above its own key row.
import { useState, type ReactElement } from 'react';
import { capyApiSettings } from '../../shared/capyLinks';
import { useT } from '../../shared/i18n/react';
import { integrationError, openExternal, useIntegrationsSource } from './integrationsData';
import { toast } from './store';
import './CapyConnect.css';

const externalIcon = (
  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.2 3H3v8h8V8.8M7.8 3H11v3.2M10.7 3.3 6.3 7.7" />
  </svg>
);

/** What Capy is, why someone would want it, and that the rest of yoji runs without it. */
export function CapyAbout(): ReactElement {
  const t = useT();
  return (
    <div className="capc-about">
      <p>{t('agents.capy.what')}</p>
      <p className="capc-quiet">{t('agents.capy.optional')}</p>
    </div>
  );
}

/**
 * Making a key: Capy's API settings, where keys are made. Capy shows a key only once, so a lost key is a new one there.
 * Numbered as step one in CapyConnect; Settings, whose key row follows, draws it without the number.
 */
export function CapyKeyStep({ n }: { n?: number }): ReactElement {
  const t = useT();
  return (
    <div className="capc-step">
      {n ? <span className="capc-n" aria-hidden="true">{n}</span> : null}
      <div className="capc-body">
        <b>{t('agents.capy.step1')}</b>
        <span className="capc-quiet">{t('agents.capy.step1Note')}</span>
        <div>
          <button type="button" className="btn" onClick={() => openExternal(capyApiSettings())}>
            {t('agents.capy.openKeys')}
            {externalIcon}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The whole connection: what Capy is, step one, and step two, the key checked with Capy before it's saved. */
export function CapyConnect(): ReactElement {
  const source = useIntegrationsSource();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const t = useT();
  const ready = !!source && !busy && !!key.trim();
  const connect = () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    source.connectCapy(key).then(
      () => toast(t('settings.connectedName', { name: 'Capy' }), false, 'success'),
      (e: unknown) => {
        setBusy(false);
        setError(integrationError(e));
      },
    );
  };
  return (
    <section className="capc" aria-label={t('agents.capy.title')}>
      <b className="capc-title">{t('agents.capy.title')}</b>
      <CapyAbout />
      <CapyKeyStep n={1} />
      <div className="capc-step">
        <span className="capc-n" aria-hidden="true">2</span>
        <form
          className="capc-body"
          onSubmit={(e) => {
            e.preventDefault();
            connect();
          }}
        >
          <b>{t('agents.capy.step2')}</b>
          <div className="capc-row">
            <input
              className={`st-in${error ? ' bad' : ''}`}
              type="password"
              value={key}
              spellCheck={false}
              autoComplete="off"
              aria-label={t('settings.agents.capyKey')}
              aria-invalid={!!error}
              placeholder={t('settings.agents.capyKeyPlaceholder')}
              onChange={(e) => {
                setKey(e.target.value);
                setError(null);
              }}
            />
            <button type="submit" className="btn pri" disabled={!ready}>
              {busy ? t('agents.capy.checking') : t('settings.connect')}
            </button>
          </div>
          {error ? (
            <span className="capc-err" role="alert">
              {error}
            </span>
          ) : (
            <span className="capc-quiet">{t('agents.capy.checkNote')}</span>
          )}
        </form>
      </div>
    </section>
  );
}
