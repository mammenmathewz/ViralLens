// Small, complete PDFs with byte-accurate xref offsets. Content streams are ASCII.
export function pdfFixture(pages: string[]) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [" +
      pages.map((_, i) => 4 + i * 2 + " 0 R").join(" ") +
      "] /Count " +
      pages.length +
      " >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  ];
  for (const [i, content] of pages.entries()) {
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents " +
        (5 + i * 2) +
        " 0 R >>",
      "<< /Length " +
        Buffer.byteLength(content) +
        " >>\nstream\n" +
        content +
        "\nendstream",
    );
  }
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((s, i) => {
    offsets.push(pdf.length);
    pdf += i + 1 + " 0 obj\n" + s + "\nendobj\n";
  });
  const xref = pdf.length;
  pdf += "xref\n0 " + offsets.length + "\n0000000000 65535 f \n";
  for (const n of offsets.slice(1))
    pdf += String(n).padStart(10, "0") + " 00000 n \n";
  return (
    pdf +
    "trailer\n<< /Size " +
    offsets.length +
    " /Root 1 0 R >>\nstartxref\n" +
    xref +
    "\n%%EOF"
  );
}
const cell = (x: number, y: number, text: string) =>
  "BT /F1 12 Tf 1 0 0 1 " + x + " " + y + " Tm (" + text + ") Tj ET";
export const sample = pdfFixture([
  [
    cell(40, 740, "Caf\\351 policy"),
    cell(40, 700, "Employee"),
    cell(260, 700, "Leave"),
    cell(40, 682, "Permanent"),
    cell(260, 682, "24.50 days"),
  ].join("\n"),
  cell(40, 740, "Second page."),
  "",
]);
