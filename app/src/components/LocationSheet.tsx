import { useTranslation } from 'react-i18next';
import { BottomSheet } from './BottomSheet';

// docs/87 — the Location panel, shared by the record screen and the
// schedule screen. The field sits at the top (the panel's Done beside the
// title) so both stay above the phone keyboard; places follow as chips,
// most used first. Picking one closes the panel; Enter closes it too.
export function LocationSheet({
  value,
  suggestions,
  onType,
  onPick,
  onClose,
}: {
  value: string;
  suggestions: string[];
  onType: (value: string) => void;
  // A chip (then the panel closes) or Clear (null; it stays open).
  onPick: (value: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <BottomSheet title={t('transaction.location')} onClose={onClose} tall focusInput>
      <div className="location-sheet-field">
        <input
          className="text-input"
          placeholder={t('transaction.optional')}
          value={value}
          enterKeyHint="done"
          onChange={(e) => onType(e.target.value)}
          onKeyDown={(e) => {
            // preventDefault: closing hands focus back to the Location
            // row, and the rest of this Enter press would "click" it and
            // open the panel again.
            if (e.key === 'Enter') {
              e.preventDefault();
              onClose();
            }
          }}
        />
      </div>
      {value && (
        <button type="button" className="text-link location-clear" onClick={() => onPick(null)}>
          {t('record.clearLocation')}
        </button>
      )}
      <div className="chip-row location-suggestions">
        {suggestions.map((m) => (
          <button
            type="button"
            key={m}
            title={m}
            className={`chip${m === value ? ' picked' : ''}`}
            onClick={() => {
              onPick(m);
              onClose();
            }}
          >
            {m}
          </button>
        ))}
      </div>
    </BottomSheet>
  );
}
