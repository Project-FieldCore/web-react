import type { ReactNode } from 'react';

/** Agrupa as telas como no menu lateral — mostra ao usuário "onde ele está" logo no topo. */
export type PageSection = 'Operação' | 'Cadastros';

/**
 * Cabeçalho padrão das telas: área do menu (eyebrow), título, descrição e ações.
 * As ações ficam sempre à direita no desktop e quebram para baixo no mobile, sem estourar a largura.
 */
export function PageHeader({
  section,
  title,
  description,
  actions,
}: {
  section: PageSection;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="mb-1.5 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-brandgreen-600">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brandgreen-500" />
          {section}
        </p>
        <h1 className="text-2xl font-extrabold leading-tight text-navy-900 sm:text-[1.75rem]">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-start gap-3 sm:justify-end sm:shrink-0">{actions}</div>}
    </header>
  );
}
