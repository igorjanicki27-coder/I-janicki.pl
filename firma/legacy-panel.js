import { legacyPanelDestination } from './routes.mjs?v=2';

window.location.replace(legacyPanelDestination(
  window.location.pathname,
  sessionStorage.getItem('ijanicki_firma_activeFirm'),
));
