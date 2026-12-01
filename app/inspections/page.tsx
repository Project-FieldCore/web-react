'use client';

import { PageHeader } from '@/components/PageHeader';
import { useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useAppStore } from '@/store/app-store';
import { EmptyState, ErrorState, LoadingState } from '@/components/States';
import { InspectionStatusBadge, PriorityTag } from '@/components/Badges';
import { FilterSelect, Pagination, SortSelect, type SortOption } from '@/components/ListControls';
import { formatDateTime } from '@/lib/inspection-display';
import { inspectionStatusToApi, listInspections } from '@/lib/inspections-api';
import { ExportCsvButton } from '@/components/ExportCsvButton';
import { CSV_FILE_NAMES, INSPECTIONS_EXPORT_LIMIT, exportInspectionsCsv } from '@/lib/csv-export-api';
import { usePagedList } from '@/hooks/usePagedList';
import type { Inspection, InspectionStatus } from '@/types';

const STATUS_FILTERS: { value: 'TODAS' | InspectionStatus; label: string }[] = [
  { value: 'TODAS', label: 'Todos os estados' },
  { value: 'ATRIBUIDA', label: 'Atribuídas' },
  { value: 'EM_ANDAMENTO', label: 'Em andamento' },
  { value: 'ENVIADA', label: 'Aguardando revisão' },
  { value: 'EM_REVISAO', label: 'Em revisão' },
  { value: 'APROVADA', label: 'Aprovadas' },
  { value: 'REPROVADA', label: 'Reprovadas' },
  { value: 'CANCELADA', label: 'Canceladas' },
];

const SORT_OPTIONS: SortOption[] = [
  { label: 'Prazo (mais próximo)', sort: { field: 'scheduledFor', dir: 'asc' } },
  { label: 'Prazo (mais distante)', sort: { field: 'scheduledFor', dir: 'desc' } },
  { label: 'Prioridade', sort: { field: 'priority', dir: 'desc' } },
  { label: 'Estado', sort: { field: 'status', dir: 'asc' } },
  { label: 'Mais recentes', sort: { field: 'createdAt', dir: 'desc' } },
];

interface InspectionFilters {
  status: 'TODAS' | InspectionStatus;
  technicianId: string;
  clientId: string;
  scheduledFrom: string;
  scheduledTo: string;
}

const INITIAL_FILTERS: InspectionFilters = {
  status: 'TODAS',
  technicianId: 'TODOS',
  clientId: 'TODOS',
  scheduledFrom: '',
  scheduledTo: '',
};

/** Filtros da tela → filtros da API (a lista e a exportação CSV usam o mesmo mapeamento). */
function toApiFilters(filters: InspectionFilters) {
  return {
    status: filters.status === 'TODAS' ? undefined : inspectionStatusToApi(filters.status),
    technicianId: filters.technicianId === 'TODOS' ? undefined : filters.technicianId,
    clientId: filters.clientId === 'TODOS' ? undefined : filters.clientId,
    scheduledFrom: toIso(filters.scheduledFrom),
    scheduledTo: toIso(filters.scheduledTo),
  };
}

function toIso(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/**
 * UC-15 — Acompanhar inspeções (PBI-0030.2).
 * A lista vem de GET /inspections, com filtros de estado, período, técnico e cliente.
 */
export default function InspectionsListPage() {
  const clients = useAppStore((s) => s.clients);
  const users = useAppStore((s) => s.users);
  const loadClients = useAppStore((s) => s.loadClients);
  const loadUsers = useAppStore((s) => s.loadUsers);
  const technicians = users.filter((u) => u.role === 'TECHNICIAN' && u.status === 'ATIVO');

  const list = usePagedList<Inspection, InspectionFilters>(
    (query) => listInspections({ ...query, filters: toApiFilters(query.filters) }),
    {
      size: 20,
      sort: SORT_OPTIONS[0].sort,
      filters: INITIAL_FILTERS,
      onLoaded: (items) => {
        useAppStore.setState((s) => {
          const incoming = new Map(items.map((item) => [item.id, item]));
          const merged = s.inspections.map((current) => {
            const next = incoming.get(current.id);
            if (!next) return current;
            incoming.delete(current.id);
            return {
              ...current,
              clienteId: next.clienteId,
              localId: next.localId,
              tecnicoId: next.tecnicoId,
              prioridade: next.prioridade,
              dataPrevista: next.dataPrevista,
              orientacoes: next.orientacoes,
              status: next.status,
              cancelamento: next.cancelamento ?? current.cancelamento,
              version: next.version,
            };
          });
          return { inspections: [...merged, ...incoming.values()] };
        });
      },
    }
  );

  // Exporta exatamente o que está filtrado na lista (mesma busca, filtros e ordenação).
  const exportCsv = useCallback(
    () => exportInspectionsCsv({ sort: list.sort, q: list.q, filters: toApiFilters(list.filters) }),
    [list.sort, list.q, list.filters]
  );

  useEffect(() => {
    void loadClients();
    void loadUsers();
  }, [loadClients, loadUsers]);

  const clientName = (id: string) => clients.find((c) => c.id === id)?.nome ?? '—';
  const techName = (id: string) => users.find((u) => u.id === id)?.nome ?? '—';

  return (
    <div className="w-full min-w-0">
      <PageHeader
        section="Operação"
        title="Inspeções"
        description="Acompanhe o andamento e abra a revisão das inspeções enviadas (UC-15, UC-16)"
        actions={
        <ExportCsvButton
          fileName={CSV_FILE_NAMES.inspections}
          onExport={exportCsv}
          disabled={list.status !== 'ready' || list.meta?.totalElements === 0}
          disabledReason="Não há inspeções para exportar."
          note={
            list.meta && list.meta.totalElements > INSPECTIONS_EXPORT_LIMIT
              ? `Serão exportadas as primeiras ${INSPECTIONS_EXPORT_LIMIT.toLocaleString('pt-BR')} inspeções.`
              : undefined
          }
        />
        }
      />

      {list.filters.status === 'ENVIADA' && (
        <p className="text-sm text-slate-600 mb-4">
          <Link href="/inspections/review-queue" className="font-bold text-navy-700 underline">
            Abrir fila de revisão
          </Link>
        </p>
      )}

      <div className="flex flex-col gap-3 mb-4 bg-white border border-slate-200 rounded-2xl p-3 sm:p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 [&_select]:w-full">
          <FilterSelect
            label="Estado"
            value={list.filters.status}
            options={STATUS_FILTERS}
            onChange={(status) => list.setFilter('status', status)}
          />
          <FilterSelect
            label="Técnico"
            value={list.filters.technicianId}
            options={[{ value: 'TODOS', label: 'Todos os técnicos' }, ...technicians.map((t) => ({ value: t.id, label: t.nome }))]}
            onChange={(technicianId) => list.setFilter('technicianId', technicianId)}
          />
          <FilterSelect
            label="Cliente"
            value={list.filters.clientId}
            options={[{ value: 'TODOS', label: 'Todos os clientes' }, ...clients.map((c) => ({ value: c.id, label: c.nome }))]}
            onChange={(clientId) => list.setFilter('clientId', clientId)}
          />
          <SortSelect value={list.sort} options={SORT_OPTIONS} onChange={list.setSort} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-3 border-t border-slate-100 items-end">
          <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Prazo de
            <input
              type="datetime-local"
              aria-label="Data inicial"
              value={list.filters.scheduledFrom}
              onChange={(e) => list.setFilter('scheduledFrom', e.target.value)}
              className="w-full normal-case font-normal"
            />
          </label>
          <label className="flex flex-col gap-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Prazo até
            <input
              type="datetime-local"
              aria-label="Data final"
              value={list.filters.scheduledTo}
              onChange={(e) => list.setFilter('scheduledTo', e.target.value)}
              className="w-full normal-case font-normal"
            />
          </label>
          {list.hasActiveFilters && (
            <button type="button" onClick={list.clear} className="xl:col-start-4 justify-self-start xl:justify-self-end text-xs font-bold text-navy-700 underline pb-3">
              Limpar filtros
            </button>
          )}
        </div>
      </div>

      {list.status === 'loading' && <LoadingState label="Carregando inspeções..." />}
      {list.status === 'error' && (
        <ErrorState
          title={list.errorCopy?.title}
          message={list.error ?? 'Não foi possível carregar as inspeções.'}
          onRetry={list.errorCopy?.retry === false ? undefined : list.reload}
        />
      )}

      {list.status === 'ready' && (
        <div className={`bg-white border border-slate-200 rounded-2xl overflow-hidden ${list.refreshing ? 'opacity-70' : ''}`}>
          <table className="hidden xl:table w-full text-sm table-fixed">
            <colgroup>
              <col className="w-[25%]" />
              <col className="w-[20%]" />
              <col className="w-[15%]" />
              <col className="w-[25%]" />
              <col className="w-[15%]" />
            </colgroup>
            <thead>
              <tr className="text-left text-slate-500 text-xs uppercase border-b border-slate-100">
                <th className="px-5 py-3">Cliente</th>
                <th className="px-5 py-3">Técnico</th>
                <th className="px-5 py-3">Prioridade</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Previsão</th>
              </tr>
            </thead>
            <tbody>
              {list.items.map((i) => (
                <tr key={i.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50">
                  <td className="px-5 py-3 font-semibold text-navy-900 truncate">
                    <Link href={`/inspections/${i.id}`}>{clientName(i.clienteId)}</Link>
                  </td>
                  <td className="px-5 py-3 text-slate-600 truncate">{techName(i.tecnicoId)}</td>
                  <td className="px-5 py-3"><PriorityTag priority={i.prioridade} /></td>
                  <td className="px-5 py-3"><InspectionStatusBadge status={i.status} /></td>
                  <td className="px-5 py-3 text-slate-500 font-mono text-xs">{formatDateTime(i.dataPrevista)}</td>
                </tr>
              ))}
              {list.items.length === 0 && (
                <tr><td colSpan={5}><EmptyState title="Nenhuma inspeção encontrada" description="Ajuste os filtros para ver outros resultados." /></td></tr>
              )}
            </tbody>
          </table>

          <div className="xl:hidden divide-y divide-slate-100">
            {list.items.map((i) => (
              <Link key={i.id} href={`/inspections/${i.id}`} className="block p-4 hover:bg-slate-50">
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-navy-900 truncate">{clientName(i.clienteId)}</div>
                  </div>
                  <InspectionStatusBadge status={i.status} />
                </div>
                <div className="flex items-center justify-between gap-3 text-sm text-slate-600 mb-2">
                  <span className="truncate min-w-0">{techName(i.tecnicoId)}</span>
                  <PriorityTag priority={i.prioridade} />
                </div>
                <div className="text-xs font-mono text-slate-500">{formatDateTime(i.dataPrevista)}</div>
              </Link>
            ))}
            {list.items.length === 0 && (
              <EmptyState title="Nenhuma inspeção encontrada" description="Ajuste os filtros para ver outros resultados." />
            )}
          </div>
          <div className="px-4">
            <Pagination meta={list.meta} onPage={list.setPage} onSize={list.setSize} />
          </div>
        </div>
      )}
    </div>
  );
}
