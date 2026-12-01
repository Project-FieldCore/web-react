'use client';

import { PAGE_SIZE_OPTIONS, type PageMeta, type Sort } from '@/lib/paged-list';

/** Campo de busca textual (o debounce fica no usePagedList). */
export function SearchBox({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      className="border border-slate-300 hover:border-slate-400 rounded-xl pl-9 pr-3 py-2 text-xs text-slate-600 placeholder:text-slate-400 w-full sm:w-72 bg-white shadow-sm transition-all focus:outline-none focus:border-navy-700 focus:ring-4 focus:ring-navy-700/10 bg-no-repeat bg-[length:1rem] bg-[position:0.7rem_center] bg-[url('data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20fill=%27none%27%20viewBox=%270%200%2024%2024%27%20stroke=%27%2394a3b8%27%20stroke-width=%272%27%3E%3Cpath%20stroke-linecap=%27round%27%20stroke-linejoin=%27round%27%20d=%27M21%2021l-6-6m2-5a7%207%200%2011-14%200%207%207%200%200114%200z%27/%3E%3C/svg%3E')]"
    />
  );
}

/** Filtro explícito de lista (ex.: perfil, status). */
export function FilterSelect<V extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: { value: V; label: string }[];
  onChange: (value: V) => void;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as V)}
      aria-label={label}
      className="ui-select text-xs"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export interface SortOption {
  label: string;
  sort: Sort;
}

/** Ordenação por seletor (para listas em cartões, sem cabeçalho de tabela). */
export function SortSelect({
  value,
  options,
  onChange,
}: {
  value: Sort;
  options: SortOption[];
  onChange: (sort: Sort) => void;
}) {
  const index = options.findIndex((o) => o.sort.field === value.field && o.sort.dir === value.dir);
  return (
    <select
      value={index}
      onChange={(e) => onChange(options[Number(e.target.value)].sort)}
      aria-label="Ordenar por"
      className="ui-select text-xs"
    >
      {options.map((o, i) => (
        <option key={`${o.sort.field}-${o.sort.dir}`} value={i}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

/** Cabeçalho de tabela clicável: ordena pelo campo e mostra a direção atual. */
export function SortableTh({
  label,
  field,
  sort,
  onSort,
}: {
  label: string;
  field: string;
  sort: Sort;
  onSort: (field: string) => void;
}) {
  const active = sort.field === field;
  return (
    <th className="px-5 py-3" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => onSort(field)} className="inline-flex items-center gap-1 uppercase font-inherit hover:text-navy-700 transition-colors">
        {label}
        <span aria-hidden="true" className={active ? 'text-navy-700' : 'text-slate-300'}>
          {active ? (sort.dir === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  );
}

/** "Mostrando 21–40 de 135", página anterior/próxima e itens por página. */
export function Pagination({
  meta,
  onPage,
  onSize,
  sizeOptions = PAGE_SIZE_OPTIONS,
}: {
  meta: PageMeta | null;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
  sizeOptions?: number[];
}) {
  if (!meta || meta.totalElements === 0) return null;
  const from = meta.page * meta.size + 1;
  const to = Math.min((meta.page + 1) * meta.size, meta.totalElements);
  const hasPrevious = meta.page > 0;
  const hasNext = meta.page + 1 < meta.totalPages;
  const options = sizeOptions.includes(meta.size) ? sizeOptions : [...sizeOptions, meta.size].sort((a, b) => a - b);
  return (
    <nav aria-label="Paginação" className="flex items-center justify-between gap-3 flex-wrap px-1 py-3 text-xs text-slate-500">
      <span>
        Mostrando {from}–{to} de {meta.totalElements}
      </span>
      <div className="flex items-center gap-3 flex-wrap">
        <label className="flex items-center gap-1.5">
          Por página
          <select
            value={meta.size}
            onChange={(e) => onSize(Number(e.target.value))}
            className="ui-select ui-select--compact text-xs"
          >
            {options.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onPage(meta.page - 1)}
            disabled={!hasPrevious}
            className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-semibold text-slate-600 shadow-sm transition-all hover:border-navy-700 hover:text-navy-700 disabled:opacity-40 disabled:hover:border-slate-300 disabled:hover:text-slate-600"
          >
            Anterior
          </button>
          <span aria-current="page">
            Página {meta.page + 1} de {Math.max(meta.totalPages, 1)}
          </span>
          <button
            type="button"
            onClick={() => onPage(meta.page + 1)}
            disabled={!hasNext}
            className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white font-semibold text-slate-600 shadow-sm transition-all hover:border-navy-700 hover:text-navy-700 disabled:opacity-40 disabled:hover:border-slate-300 disabled:hover:text-slate-600"
          >
            Próxima
          </button>
        </div>
      </div>
    </nav>
  );
}
