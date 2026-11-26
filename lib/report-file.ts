export type SaveReportFile = (filename: string, bytes: Uint8Array) => Promise<boolean>;

export async function downloadReportFile(filename: string, bytes: Uint8Array) {
  const isPdf = filename.endsWith('.pdf');
  const type = isPdf ? 'application/pdf' : 'text/plain;charset=utf-8';
  const objectUrl = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type }));
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), isPdf ? 60_000 : 1_000);
  return true;
}
