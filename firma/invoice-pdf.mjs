const a4Width = 210 * 96 / 25.4;
const a4Height = 297 * 96 / 25.4;
const fonts = [
  { family: 'Arimo', weight: 400, file: 'arimo-400.ttf' },
  { family: 'Arimo', weight: 700, file: 'arimo-700.ttf' },
  { family: 'JetBrains Mono', weight: 700, file: 'jetbrains-bold.ttf' },
];

async function loadFont({ family, weight, file }, pdf) {
  const response = await fetch(new URL(`./fonts/${file}`, import.meta.url));
  if (!response.ok) throw new Error(`Nie udało się wczytać fontu ${family}.`);
  const blob = await response.blob();
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  pdf.addFileToVFS(file, data);
  return { family, weight, style: 'normal', src: [{ url: file, format: 'truetype' }] };
}

// Eksporter działa w dokumencie podglądu, aby użyć dokładnie jego stylów i fontów.
window.createInvoicePdf = async () => {
  const { jsPDF } = await import('./vendor/jspdf-4.2.1.mjs');
  const pdf = new jsPDF({
    unit: 'px',
    hotfixes: ['px_scaling'],
    format: [a4Width, a4Height],
    compress: true,
    putOnlyUsedFonts: true,
  });
  pdf.setProperties({ title: document.title });
  // Konwerter HTML przekazuje null, co pomija domyślną kompresję obrazów.
  const addImage = pdf.addImage.bind(pdf);
  pdf.addImage = (image, format, x, y, width, height, alias, compression, rotation) =>
    addImage(image, format, x, y, width, height, alias, compression ?? 'FAST', rotation);
  const fontFaces = await Promise.all(fonts.map((font) => loadFont(font, pdf)));
  const sheets = [...document.querySelectorAll('.page-stage .sheet')];
  const capture = document.createElement('div');
  capture.style.cssText = 'position:absolute;top:0;left:-10000px;';
  document.body.append(capture);
  try {
    for (const [index, sheet] of sheets.entries()) {
      if (index) pdf.addPage();
      const page = sheet.cloneNode(true);
      page.style.transform = 'none';
      page.style.minHeight = `${a4Height - 1}px`;
      capture.replaceChildren(page);
      // Długą, niepodzielną w tabeli pozycję eksporter rozkłada na kolejne kartki.
      const autoPaging = parseFloat(getComputedStyle(page).height) > a4Height ? 'text' : false;
      await pdf.html(page, {
        width: a4Width,
        windowWidth: a4Width,
        autoPaging,
        fontFaces,
        html2canvas: { logging: false },
      });
    }
    return pdf.output('blob');
  } finally {
    capture.remove();
  }
};
