import { legacyPanelDestination } from './routes.mjs?v=4';

window.location.replace(legacyPanelDestination(
  window.location.pathname,
  sessionStorage.getItem('ijanicki_firma_activeFirm'),
));
