import { usePublicSettings } from '../api/session';

/**
 * The shop's logo from Settings → Business (the client's SVG in the demo data). Until one is
 * uploaded, the "HCF" lettering from the mock-ups is shown instead.
 */
export function Logo({ className, fallback }: { className: string; fallback: string }) {
  const settings = usePublicSettings();
  if (settings.data?.hasLogo) {
    return <img className={className} src="/api/assets/logo" alt={settings.data.businessName} />;
  }
  return <span className={`${className} ${className}--text`}>{fallback}</span>;
}
