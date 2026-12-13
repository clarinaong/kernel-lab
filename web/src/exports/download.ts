export type ExportFormat = 'json' | 'csv';
export function exportFilename(
  module: 'cpu' | 'memory',
  time: string,
  format: ExportFormat,
  name?: string,
): string {
  const safeName = name
    ?.normalize('NFKD')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 60)
    .replace(/[-_]+$/g, '');
  return `kernellab-${module}${safeName ? `-${safeName}` : ''}-${time.replace(/[:.]/g, '-')}.${format}`;
}
export function downloadFile(
  contents: string,
  filename: string,
  format: ExportFormat,
): void {
  const blob = new Blob([contents], {
    type:
      format === 'json'
        ? 'application/json;charset=utf-8'
        : 'text/csv;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  let link: HTMLAnchorElement | undefined;
  try {
    link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    link.click();
  } finally {
    link?.remove();
    // Defer revocation until the browser has initiated the local download.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
