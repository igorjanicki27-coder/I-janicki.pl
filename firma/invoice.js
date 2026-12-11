import { formatCurrency, formatDate } from './logic.js';

const invoiceFont = new URL('./fonts/arimo-400.ttf', import.meta.url).href;
const invoiceBoldFont = new URL('./fonts/arimo-700.ttf', import.meta.url).href;
const invoiceNumberFont = new URL('./fonts/jetbrains-bold.ttf', import.meta.url).href;
const invoicePdfModule = new URL('./invoice-pdf.mjs?v=1', import.meta.url).href;
const invoiceLogo = new URL('./logo-faktury.png', import.meta.url).href;
let closeInvoicePreview;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildInvoiceHtml(invoice, firm, issuer, logoDataUri) {
  const buyer = invoice.buyerSnapshot || {
    name: firm.name,
    nip: firm.nip,
    address1: firm.address1,
    address2: firm.address2,
    phone: firm.phone,
    email: firm.email,
  };

  // Backward compat: old snapshots may have `address` instead of address1/address2
  const buyerAddr1 = buyer.address1 || buyer.address || '';
  const buyerAddr2 = buyer.address2 || '';

  const items = Array.isArray(invoice.items) && invoice.items.length > 0
    ? invoice.items
    : [{ description: invoice.title || 'Usługa', quantity: 1, unitPrice: invoice.amount || 0 }];

  const subtotal = items.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unitPrice || 0), 0);
  const invoiceName = 'FAKTURA ZWOLNIONA';
  const footerNote = 'Działalność nierejestrowana prowadzona na podstawie art. 5 ust. 1 ustawy Prawo przedsiębiorców. Sprzedaż zwolniona z VAT na podstawie art. 113 ust. 1 ustawy o VAT.';

  const rowsMarkup = items
    .map(
      (item, index) => `
        <tr>
          <td>${index + 1}</td>
          <td>${escapeHtml(item.description)}</td>
          <td>${escapeHtml(item.quantity)}</td>
          <td>${formatCurrency(item.unitPrice)}</td>
          <td>zw.</td>
          <td>${formatCurrency(Number(item.quantity || 0) * Number(item.unitPrice || 0))}</td>
        </tr>
      `
    )
    .join('');

  // Buyer lines – NIP nad adresem, pomiń puste
  const buyerLines = [];
  if (buyer.name) buyerLines.push(`<div class="party-name">${escapeHtml(buyer.name)}</div>`);
  if (buyer.nip) buyerLines.push(`<div class="party-detail">NIP: ${escapeHtml(buyer.nip)}</div>`);
  // Separator po NIP, przed adresem
  if (buyer.nip && (buyerAddr1 || buyerAddr2)) buyerLines.push(`<div class="party-sep"></div>`);
  if (buyerAddr1) buyerLines.push(`<div class="party-addr">${escapeHtml(buyerAddr1)}</div>`);
  if (buyerAddr2) buyerLines.push(`<div class="party-addr">${escapeHtml(buyerAddr2)}</div>`);
  // Separator po adresie, przed tel/email
  if ((buyerAddr1 || buyerAddr2) && (buyer.phone || buyer.email)) buyerLines.push(`<div class="party-sep"></div>`);
  if (buyer.phone) buyerLines.push(`<div class="party-detail">tel. ${escapeHtml(buyer.phone)}</div>`);
  if (buyer.email) buyerLines.push(`<div class="party-detail">${escapeHtml(buyer.email)}</div>`);

  return `<!doctype html>
  <html lang="pl">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(invoice.number)} — ${escapeHtml(invoiceName)}</title>
    <script type="module" src="${invoicePdfModule}"></script>
    <style>
      @font-face {
        font-family: Arimo;
        src: url("${invoiceFont}") format("truetype");
        font-weight: 400;
      }
      @font-face {
        font-family: Arimo;
        src: url("${invoiceBoldFont}") format("truetype");
        font-weight: 700;
      }
      @font-face {
        font-family: 'JetBrains Mono';
        src: url("${invoiceNumberFont}") format("truetype");
        font-weight: 700;
      }
      @page { size: A4 portrait; margin: 20mm 22mm 18mm; }
      :root { color-scheme: light; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: #dbe3ee;
        color: #101827;
        font-family: Arimo, Arial, sans-serif;
        line-height: 1.15;
      }

      .page-stage {
        min-height: 100vh;
        padding: 24px 12px 40px;
      }

      .sheet {
        width: 210mm;
        min-height: 297mm;
        display: flex;
        flex-direction: column;
        padding: 20mm 22mm 18mm;
        background: white;
      }
      /* === HEADER === */
      .inv-header {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        align-items: start;
        margin-bottom: 20px;
      }
      .inv-header-left {
        position: relative;
        width: 260px;
        height: 44px;
        margin-left: -48px;
        margin-top: -56px;
        align-self: start;
        overflow: visible;
      }
      .inv-header-left img {
        position: absolute;
        left: -12px;
        top: -6px;
        width: 280px;
        max-width: none;
        max-height: none;
        display: block;
      }
      .inv-header-center {
        text-align: center;
      }
      .inv-header-center h1 {
        font-size: 14px;
        font-weight: 700;
        margin: 0 0 4px;
        letter-spacing: 0.04em;
        color: #475569;
      }
      .inv-header-center .inv-number {
        font-size: 20px;
        font-weight: 700;
        color: #0f172a;
        font-family: 'JetBrains Mono', monospace;
      }
      .inv-header-right {
        flex: 0 0 auto;
        text-align: right;
        font-size: 13px;
        color: #64748b;
        padding-top: 4px;
      }
      .inv-header-right strong {
        display: block;
        font-size: 11px;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: #94a3b8;
        margin-bottom: 2px;
      }
      /* === PARTIES === */
      .parties {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 24px;
        margin-bottom: 16px;
      }
      .party {
        font-size: 14px;
        line-height: 1.7;
        text-align: center;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 24px 20px;
        background: #f8fafc;
        overflow-wrap: anywhere;
      }
      .party > strong {
        display: block;
        font-size: 11px;
        text-transform: uppercase;
        letter-spacing: 0.1em;
        color: #64748b;
        margin-bottom: 10px;
        text-align: center;
      }
      .party .party-name {
        font-weight: 700;
        font-size: 15px;
        margin-bottom: 8px;
        padding-bottom: 8px;
        border-bottom: 1px solid #e7edf4;
        max-width: 60%;
        margin-left: auto;
        margin-right: auto;
      }
      .party .party-addr {
        color: #334155;
      }
      .party .party-sep {
        margin: 8px auto 0;
        padding-top: 8px;
        border-top: 1px solid #e7edf4;
        color: #334155;
        max-width: 60%;
      }
      .party .party-detail {
        color: #334155;
        font-size: 13px;
      }
      .party .party-email-placeholder {
        color: #94a3b8;
        font-style: italic;
      }
      /* === ITEMS BOX === */
      .items-box {
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 16px 20px;
        background: #f8fafc;
        margin-bottom: 10px;
      }
      /* === TABLE === */
      table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
        overflow-wrap: anywhere;
      }
      .item-index { width: 6.55%; }
      .item-quantity { width: 9.9%; }
      .item-unit-price { width: 12.45%; }
      .item-vat { width: 7.35%; }
      .item-value { width: 14.05%; }
      thead th {
        padding: 10px 10px;
        border-bottom: 2px solid #dbe4ef;
        font-size: 11px;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: #64748b;
        text-align: center;
        overflow-wrap: normal;
      }
      thead th:nth-child(2) {
        text-align: left;
      }
      tbody td {
        padding: 14px 10px;
        border-bottom: 1px solid #eef2f7;
        vertical-align: top;
        font-size: 13px;
        text-align: center;
      }
      tbody td:nth-child(2) {
        text-align: left;
      }

      tbody tr:last-child td {
        border-bottom: 0;
      }
      .sheet-spacer {
        flex: 1;
      }
      .page-bottom {
        flex-shrink: 0;
      }
      /* === SIGNATURE === */
      .signature-area {
        margin-top: 10px;
        display: flex;
        justify-content: space-between;
        flex-shrink: 0;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .signature-area > div {
        width: 180px;
        border-top: 1px solid #94a3b8;
        padding-top: 6px;
        font-size: 11px;
        color: #94a3b8;
        text-align: center;
      }
      /* === TOTAL === */
      .total-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-top: 20px;
        padding-top: 16px;
        border-top: 2px solid #101827;
        font-size: 18px;
        font-weight: 700;
      }
      .total-row .total-label {
        text-transform: uppercase;
        letter-spacing: 0.06em;
      }
      /* === NOTES === */
      .notes-block {
        margin-top: 20px;
        padding-top: 16px;
        border-top: 1px solid #dbe4ef;
        font-size: 13px;
        color: #475569;
        line-height: 1.6;
      }
      /* === FOOTER === */
      .footnote {
        margin-top: 6px;
        padding-top: 10px;
        border-top: 1px solid #dbe4ef;
        margin-left: 0;
        margin-right: 0;
        font-size: 8.2px;
        line-height: 1.15;
        letter-spacing: -0.015em;
        color: #64748b;
        flex-shrink: 0;
        overflow-wrap: anywhere;
        text-align: center;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      @media screen {
        .sheet-fit {
          width: var(--preview-width, 210mm);
          height: var(--preview-height, auto);
          margin: 0 auto;
          overflow: clip;
          box-shadow: 0 30px 80px rgba(15, 23, 42, 0.12);
        }
        .sheet-fit + .sheet-fit { margin-top: 24px; }
        .sheet {
          transform: scale(var(--preview-scale, 1));
          transform-origin: top left;
        }
      }
      @media print {
        body { background: white; }
        .page-stage { min-height: 0; padding: 0; }
        .sheet {
          width: 100%;
          /* A4 po odjęciu marginesów, z zapasem na zaokrąglenia w druku. */
          min-height: 258mm;
          padding: 0;
          -webkit-print-color-adjust: exact;
          print-color-adjust: exact;
        }
        .sheet-fit + .sheet-fit { break-before: page; }
        tr, .party, .total-row, .page-bottom { break-inside: avoid; }
      }
    </style>
  </head>
  <body>
    <div class="page-stage">
    <div class="sheet-fit">
    <section class="sheet">
      <!-- HEADER -->
      <div class="inv-header">
        <div class="inv-header-left">
          ${logoDataUri ? `<img src="${logoDataUri}" alt="Logo" />` : ''}
        </div>
        <div class="inv-header-center">
          <h1>${escapeHtml(invoiceName)}</h1>
          <div class="inv-number">${escapeHtml(invoice.number)}</div>
        </div>
        <div class="inv-header-right">
          <strong>Data wystawienia</strong>
          ${escapeHtml(formatDate(invoice.issueDate))}
        </div>
      </div>

      <!-- PARTIES -->
      <div class="parties">
        <div class="party">
          <strong>Sprzedawca</strong>
          <div class="party-name">Igor Janicki</div>
          <div class="party-detail">NIP: 899-304-70-85</div>
          <div class="party-sep"></div>
          <div class="party-addr">ul. Pułtuska 20/9</div>
          <div class="party-addr">53-116 Wrocław</div>
          <div class="party-sep"></div>
          <div class="party-detail">tel. 57 57 57 817</div>
          <div class="party-detail">kontakt@i-janicki.pl</div>
        </div>

        <div class="party">
          <strong>Nabywca</strong>
          ${buyerLines.join('\n          ') || '<div>—</div>'}
        </div>
      </div>

      <!-- ITEMS -->
      <div class="items-box">
      <table>
        <colgroup>
          <col class="item-index">
          <col>
          <col class="item-quantity">
          <col class="item-unit-price">
          <col class="item-vat">
          <col class="item-value">
        </colgroup>
        <thead>
          <tr>
            <th>Lp.</th>
            <th>Pozycja</th>
            <th>Ilość</th>
            <th>Cena netto</th>
            <th>VAT</th>
            <th>Wartość</th>
          </tr>
        </thead>
        <tbody>
          ${rowsMarkup}
        </tbody>
      </table>
      </div>

      <!-- TOTAL -->
      <div class="total-row">
        <span class="total-label">Razem</span>
        <span>${formatCurrency(subtotal)}</span>
      </div>

      <!-- NOTES -->
      ${invoice.notes ? `
      <div class="notes-block">
        ${escapeHtml(invoice.notes)}
      </div>
      ` : ''}

      <div class="sheet-spacer"></div>

      <div class="page-bottom">
        <!-- SIGNATURE -->
        <div class="signature-area">
          <div>Podpis sprzedawcy</div>
          <div>Podpis nabywcy</div>
        </div>

        <!-- FOOTER -->
        <div class="footnote">
          ${escapeHtml(footerNote)}
        </div>
      </div>
    </section>
    </div>
    </div>
  </body>
  </html>`;
}

function paginateInvoice(stage) {
  const firstFrame = stage.firstElementChild;
  const firstSheet = firstFrame.firstElementChild;
  const view = stage.ownerDocument.defaultView;
  const pageHeight = parseFloat(view.getComputedStyle(firstSheet).minHeight);
  const fits = (sheet) => parseFloat(view.getComputedStyle(sheet).height) <= pageHeight + 0.1;
  if (fits(firstSheet)) return [firstSheet];

  const original = firstFrame.cloneNode(true);
  const sheets = [firstSheet];
  const firstItems = firstSheet.querySelector('.items-box');
  const firstRows = firstItems.querySelector('tbody');
  const rows = [...firstRows.rows];
  const ending = [...firstSheet.querySelectorAll('.total-row, .notes-block, .sheet-spacer, .page-bottom')];
  rows.forEach((row) => row.remove());
  ending.forEach((element) => element.remove());

  const addSheet = (withItems) => {
    const frame = firstFrame.cloneNode(false);
    const sheet = firstSheet.cloneNode(false);
    sheet.append(firstSheet.querySelector('.inv-header').cloneNode(true));
    if (withItems) {
      const items = firstItems.cloneNode(false);
      const table = firstItems.querySelector('table').cloneNode(false);
      const originalTable = firstItems.querySelector('table');
      table.append(
        originalTable.querySelector('colgroup').cloneNode(true),
        originalTable.tHead.cloneNode(true),
        firstRows.cloneNode(false),
      );
      items.append(table);
      sheet.append(items);
    }
    frame.append(sheet);
    stage.append(frame);
    sheets.push(sheet);
    return sheet;
  };

  let sheet = firstSheet;
  let body = firstRows;
  for (const row of rows) {
    body.append(row);
    if (fits(sheet)) continue;
    sheet = addSheet(true);
    body = sheet.querySelector('tbody');
    body.append(row);
  }
  if (!firstRows.rows.length) firstItems.remove();
  sheet.append(...ending);
  if (!fits(sheet)) addSheet(false).append(...ending);

  // Pojedyncza pozycja lub uwaga wyższa od kartki wymaga podziału tekstu przez eksporter.
  if (sheets.some((page) => !fits(page))) {
    stage.replaceChildren(original);
    return [original.firstElementChild];
  }
  return sheets;
}

async function prepareInvoiceFrame(iframe) {
  const preview = iframe.contentDocument;
  const stage = preview?.querySelector('.page-stage');
  if (!stage) return null;
  await preview.fonts.ready;
  if (!iframe.isConnected) return null;
  return { stage, sheets: paginateInvoice(stage) };
}

function downloadInvoicePdf(pdf, invoice, firm) {
  const number = String(invoice.number ?? '').trim();
  const shortNumber = number.replace(/^(\d+)\/i-JANICKI\/(\d{4})$/, '$1/$2');
  const firmName = String(firm?.displayName ?? '').trim() || String(firm?.name ?? '').trim() || 'Firma';
  const filename = invoice.kind === 'external' ? `Faktura ${number}` : `${shortNumber || 'Faktura'} — ${firmName}`;
  const url = URL.createObjectURL(pdf);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename.replace(/[\\/:*?"<>|]+/g, '-')}.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function exportInvoiceDirect({ invoice, firm, issuer, print = false }) {
  const iframe = document.createElement('iframe');
  iframe.title = 'Dokument faktury';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;
  iframe.style.cssText = 'position:fixed;left:-10000px;top:0;width:230mm;height:297mm;border:0;';
  try {
    const loaded = new Promise((resolve) => iframe.addEventListener('load', resolve, { once: true }));
    iframe.srcdoc = buildInvoiceHtml(invoice, firm, issuer, invoiceLogo);
    document.body.appendChild(iframe);
    await loaded;
    if (!await prepareInvoiceFrame(iframe)) throw new Error('Nie udało się wczytać dokumentu faktury.');

    if (print) {
      const printWindow = iframe.contentWindow;
      // Niektóre przeglądarki wracają z print(), zanim zamknie się okno drukowania.
      let cleanupTimer;
      printWindow.addEventListener('afterprint', () => {
        clearTimeout(cleanupTimer);
        iframe.remove();
      }, { once: true });
      printWindow.print();
      if (iframe.isConnected) cleanupTimer = setTimeout(() => iframe.remove(), 300_000);
      return;
    }

    const pdf = await iframe.contentWindow.createInvoicePdf();
    downloadInvoicePdf(pdf, invoice, firm);
  } catch (error) {
    iframe.remove();
    window.alert(print ? 'Nie udało się uruchomić drukowania faktury.' : 'Nie udało się przygotować PDF. Spróbuj ponownie.');
    console.error('Nie udało się wyeksportować faktury.', error);
  } finally {
    if (!print) iframe.remove();
  }
}

export function openInvoicePreview({ invoice, firm, issuer, onSave, onCancel, downloadOnLoad = false }) {
  const html = buildInvoiceHtml(invoice, firm, issuer, invoiceLogo);

  closeInvoicePreview?.();

  const overlay = document.createElement('div');
  overlay.id = 'invoicePreviewOverlay';
  overlay.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#0f172a;display:flex;flex-direction:column;';

  const topBar = document.createElement('div');
  topBar.style.cssText = 'display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding:10px 20px;background:#1e293b;border-bottom:1px solid rgba(255,255,255,0.1);flex-shrink:0;';
  topBar.innerHTML = `
    <strong style="color:#fff;font-size:14px">Podgląd faktury · ${escapeHtml(invoice.number)}</strong>
    <div style="display:flex;flex-wrap:wrap;gap:8px">
      <button class="preview-btn preview-btn-secondary" data-action="cancel">Anuluj</button>
      <button class="preview-btn preview-btn-secondary" data-action="print" title="Otwórz PDF do drukowania" disabled>Drukuj</button>
      <button class="preview-btn preview-btn-secondary" data-action="download" disabled>Pobierz PDF</button>
      <button class="preview-btn" data-action="save">Zapisz</button>
    </div>`;

  const iframe = document.createElement('iframe');
  iframe.title = 'Faktura A4';
  iframe.style.cssText = 'flex:1;width:100%;border:0;background:#eef2f7;';
  const pdfButtons = topBar.querySelectorAll('[data-action="print"], [data-action="download"]');
  let resizeObserver;
  let pdf;

  const exportInvoice = async (print) => {
    const printTab = print ? window.open('', '_blank') : null;
    if (print && !printTab) {
      window.alert('Przeglądarka zablokowała otwarcie faktury. Możesz pobrać PDF i wydrukować go z pliku.');
      return;
    }
    if (printTab) printTab.opener = null;
    pdfButtons.forEach((button) => { button.disabled = true; });
    try {
      pdf ??= await iframe.contentWindow.createInvoicePdf();
      if (!overlay.isConnected) {
        printTab?.close();
        return;
      }
      if (printTab) {
        // Przeglądarka drukuje gotowy dokument A4 ze swojego czytnika PDF.
        const url = URL.createObjectURL(pdf);
        printTab.location.replace(url);
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } else {
        downloadInvoicePdf(pdf, invoice, firm);
      }
    } catch (error) {
      printTab?.close();
      if (overlay.isConnected) window.alert('Nie udało się przygotować PDF. Spróbuj ponownie.');
      console.error('Nie udało się przygotować PDF faktury.', error);
    } finally {
      pdfButtons.forEach((button) => { button.disabled = false; });
    }
  };

  iframe.addEventListener('load', async () => {
    const layout = await prepareInvoiceFrame(iframe);
    if (!layout) return;
    const { stage, sheets } = layout;

    const fitSheet = () => {
      // Zmiana skali całej kartki zachowuje złamania wierszy i pozycje kolumn.
      const { paddingLeft, paddingRight } = iframe.contentWindow.getComputedStyle(stage);
      const availableWidth = stage.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
      for (const sheet of sheets) {
        const { width, height } = iframe.contentWindow.getComputedStyle(sheet);
        const sheetWidth = parseFloat(width);
        const scale = Math.min(1, Math.max(1, availableWidth) / sheetWidth);
        sheet.parentElement.style.setProperty('--preview-width', `${sheetWidth * scale}px`);
        sheet.parentElement.style.setProperty('--preview-height', `${parseFloat(height) * scale}px`);
        sheet.style.setProperty('--preview-scale', scale);
      }
    };
    fitSheet();
    resizeObserver = new ResizeObserver(fitSheet);
    resizeObserver.observe(iframe);
    pdfButtons.forEach((button) => { button.disabled = false; });
    if (downloadOnLoad) void exportInvoice(false);
  }, { once: true });

  iframe.srcdoc = html;

  overlay.appendChild(topBar);
  overlay.appendChild(iframe);
  document.body.appendChild(overlay);

  // Zapis stanu podglądu, aby po odświeżeniu strony można go było przywrócić
  const previewState = { invoice, firm, issuer };
  try {
    sessionStorage.setItem('ijanicki_firma_previewInvoice', JSON.stringify(previewState));
  } catch (_) { /* quota exceeded – pomiń */ }

  const beforeUnloadHandler = (e) => {
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', beforeUnloadHandler);

  const close = () => {
    resizeObserver?.disconnect();
    overlay.remove();
    sessionStorage.removeItem('ijanicki_firma_previewInvoice');
    window.removeEventListener('beforeunload', beforeUnloadHandler);
    document.removeEventListener('keydown', escHandler);
    closeInvoicePreview = undefined;
  };
  closeInvoicePreview = close;

  // Delegacja kliknięć w overlay
  overlay.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    switch (btn.dataset.action) {
      case 'cancel':
        if (onCancel) onCancel();
        close();
        break;
      case 'save':
        if (onSave) onSave();
        close();
        break;
      case 'print':
      case 'download':
        void exportInvoice(btn.dataset.action === 'print');
        break;
    }
  });

  // Escape anuluje
  const escHandler = (e) => {
    if (e.key === 'Escape') {
      if (onCancel) onCancel();
      close();
    }
  };
  document.addEventListener('keydown', escHandler);
}
