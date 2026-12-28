import { fileUrl, shareUrl } from './url-file';

export function initializeUrlCommands(open: (url: string) => Promise<void>) {
  const dialog = document.querySelector<HTMLDialogElement>('#open-url-dialog')!;
  const form = dialog.querySelector('form')!;
  const input = document.querySelector<HTMLInputElement>('#open-url-input')!;
  const error = document.querySelector<HTMLElement>('#open-url-error')!;
  const share = document.querySelector<HTMLButtonElement>('#share-url')!;
  const shareDialog = document.querySelector<HTMLDialogElement>('#share-url-dialog')!;
  const output = document.querySelector<HTMLInputElement>('#share-url-output')!;
  const message = document.querySelector<HTMLElement>('#share-url-message')!;
  let source: string | undefined;
  document.querySelector('#open-url')!.addEventListener('click', () => {
    input.value = source ?? ''; error.textContent = ''; dialog.showModal(); input.focus(); input.select();
  });
  document.querySelector('#open-url-cancel')!.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', event => {
    event.preventDefault();
    let url: string;
    try { url = fileUrl(input.value).href; } catch (reason) { error.textContent = (reason as Error).message; input.focus(); return; }
    dialog.close(); void open(url);
  });
  async function copy() {
    const value = output.value;
    try {
      await navigator.clipboard.writeText(value);
      if (output.value === value) message.textContent = 'Link copied to clipboard.';
    } catch {
      if (output.value !== value) return;
      output.focus(); output.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { /* Leave the link selected for manual copying. */ }
      message.textContent = copied ? 'Link copied to clipboard.' : 'Select and copy the link, or try Copy link.';
    }
  }
  share.addEventListener('click', () => {
    if (!source) return;
    output.value = shareUrl(source); message.textContent = ''; shareDialog.showModal(); output.focus(); output.select(); void copy();
  });
  document.querySelector('#share-url-copy')!.addEventListener('click', () => { void copy(); });
  document.querySelector('#share-url-close')!.addEventListener('click', () => shareDialog.close());
  return {
    setSource(value?: string) {
      source = value; share.disabled = !source;
      share.title = source ? 'Copy a link to this file in the loch.js viewer' : 'Open a file from a public URL to share it';
    },
  };
}
