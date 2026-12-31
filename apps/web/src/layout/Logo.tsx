import { useState } from 'react';
import { usePublicSettings } from '../api/session';

/**
 * The shop's logo from Settings → Business (the client's SVG in the demo data). Until one is
 * uploaded, the "HCF" lettering from the mock-ups is shown instead.
 */
export function Logo({ className, fallback }: { className: string; fallback: string }) {
  const settings = usePublicSettings();
  // The image cannot be loaded (e.g. its file is missing): the lettering, never a broken image.
  const [broken, setBroken] = useState(false);
  if (settings.data?.hasLogo && !broken) {
    return (
      <img
        className={className}
        src="/api/assets/logo"
        alt={settings.data.businessName}
        onError={() => setBroken(true)}
      />
    );
  }
  return <span className={`${className} ${className}--text`}>{fallback}</span>;
}
