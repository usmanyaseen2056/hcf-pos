import { usePublicSettings } from '../api/session';
import { formatLongDate } from '../time';

/** Only on paper (US Letter): the PNG logo for printing, the business name, title and date. */
export function PrintHeader({ title }: { title: string }) {
  const settings = usePublicSettings().data;
  return (
    <div className="print-only print-header">
      {settings?.hasLogo && (
        <img src="/api/assets/print-logo" alt="" className="print-header__logo" />
      )}
      <div>
        <p className="strong">{settings?.businessName ?? 'Home Comfort Furniture'}</p>
        <p>
          {title} · {formatLongDate(new Date(), settings?.timeZone)}
        </p>
      </div>
    </div>
  );
}
