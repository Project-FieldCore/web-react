/**
 * Copia texto para a área de transferência.
 * Em HTTP (contexto inseguro) `navigator.clipboard` falha — usa fallback com textarea.
 */
export async function copyText(text: string): Promise<boolean> {
  if (typeof window === 'undefined') return false;

  if (typeof window.isSecureContext === 'boolean' && window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // cai no fallback
    }
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.width = '1px';
    textarea.style.height = '1px';
    textarea.style.padding = '0';
    textarea.style.border = 'none';
    textarea.style.outline = 'none';
    textarea.style.boxShadow = 'none';
    textarea.style.background = 'transparent';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export const COPY_FAILED_MESSAGE =
  'Não foi possível copiar. Use HTTPS ou selecione o texto e copie manualmente.';
