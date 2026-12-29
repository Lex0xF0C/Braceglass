import type { NodeLocation, PathStep } from '@braceglass/workers';
import type { Translate } from '../i18nContext';

export interface BreadcrumbProps {
  readonly location: NodeLocation | null;
  readonly t: Translate;
  readonly onStep: (step: PathStep) => void;
  readonly onCopy: (kind: 'pointer' | 'jsonPath', text: string) => void;
}

/** Path of the selected node with copyable JSON Pointer (RFC 6901) and JSONPath (RFC 9535). */
export function Breadcrumb({ location, t, onStep, onCopy }: BreadcrumbProps) {
  if (!location) {
    return (
      <div class="breadcrumb" aria-label={t('breadcrumb.label')} role="navigation">
        <span class="breadcrumb-empty">{t('breadcrumb.none')}</span>
      </div>
    );
  }
  return (
    <div class="breadcrumb" role="navigation" aria-label={t('breadcrumb.label')}>
      <ol class="breadcrumb-path">
        {location.path.map((step, position) => (
          <li key={step.id}>
            <button
              type="button"
              class="link-button"
              aria-current={position === location.path.length - 1 ? 'location' : undefined}
              onClick={() => onStep(step)}
            >
              {position === 0
                ? t('breadcrumb.root')
                : step.isIndex
                  ? `[${step.label}]`
                  : step.label}
            </button>
          </li>
        ))}
      </ol>
      <div class="breadcrumb-addresses">
        <span class="address">
          <span class="address-label">{t('breadcrumb.pointer')}</span>
          <code data-testid="pointer">{location.pointer === '' ? '""' : location.pointer}</code>
          <button type="button" onClick={() => onCopy('pointer', location.pointer)}>
            {t('breadcrumb.copyPointer')}
          </button>
        </span>
        <span class="address">
          <span class="address-label">{t('breadcrumb.jsonPath')}</span>
          <code data-testid="jsonpath">{location.jsonPath}</code>
          <button type="button" onClick={() => onCopy('jsonPath', location.jsonPath)}>
            {t('breadcrumb.copyJsonPath')}
          </button>
        </span>
      </div>
    </div>
  );
}
