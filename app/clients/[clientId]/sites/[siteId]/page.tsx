'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAppStore } from '@/store/app-store';
import { ActiveBadge } from '@/components/Badges';
import { Field, Modal } from '@/components/Modal';
import { ErrorState, LoadingState } from '@/components/States';
import { QrCodeImage } from '@/components/QrCodeImage';

/**
 * Detalhe do local + gestão dos seus equipamentos.
 * RN-010: todo equipamento pertence a um local no MVP (criado sempre a partir daqui).
 * RN-011: QR Code único — validado no store ao criar/editar.
 * RN-013: inativação em vez de exclusão física.
 */
export default function SiteDetailPage() {
  const { clientId, siteId } = useParams<{ clientId: string; siteId: string }>();
  const router = useRouter();

  const client = useAppStore((s) => s.clients.find((c) => c.id === clientId));
  const clientsStatus = useAppStore((s) => s.clientsStatus);
  const loadClients = useAppStore((s) => s.loadClients);
  const location = useAppStore((s) => s.locations.find((l) => l.id === siteId));
  const locationsStatus = useAppStore((s) => s.locationsStatus);
  const locationsError = useAppStore((s) => s.locationsError);
  const loadLocations = useAppStore((s) => s.loadLocations);
  const equipmentList = useAppStore((s) => s.equipment.filter((e) => e.localId === siteId));
  const equipmentStatus = useAppStore((s) => s.equipmentStatus);
  const equipmentError = useAppStore((s) => s.equipmentError);
  const loadEquipment = useAppStore((s) => s.loadEquipment);
  const updateLocation = useAppStore((s) => s.updateLocation);
  const setLocationActive = useAppStore((s) => s.setLocationActive);
  const createEquipment = useAppStore((s) => s.createEquipment);
  const setEquipmentActive = useAppStore((s) => s.setEquipmentActive);
  const assignEquipmentQrCode = useAppStore((s) => s.assignEquipmentQrCode);
  const [qrTarget, setQrTarget] = useState<{ id: string; nome: string; qrCode: string } | null>(null);

  const [showNewEquipment, setShowNewEquipment] = useState(false);
  const [nome, setNome] = useState(location?.nome ?? '');
  const [endereco, setEndereco] = useState(location?.endereco ?? '');
  const [editError, setEditError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Cliente, local e equipamentos vêm da API — carrega ao abrir (link direto/refresh).
  useEffect(() => {
    void loadClients();
    void loadLocations();
    void loadEquipment();
  }, [loadClients, loadLocations, loadEquipment]);

  // Sincroniza os campos quando o local chega (ou muda) da API.
  useEffect(() => {
    setNome(location?.nome ?? '');
    setEndereco(location?.endereco ?? '');
  }, [location?.nome, location?.endereco, location?.version]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const loading =
    (!client && (clientsStatus === 'idle' || clientsStatus === 'loading')) ||
    (!location && (locationsStatus === 'idle' || locationsStatus === 'loading'));
  if (loading) return <LoadingState label="Carregando local..." />;
  if ((!client && clientsStatus === 'error') || (!location && locationsStatus === 'error')) {
    return (
      <ErrorState
        title="Não foi possível carregar o local"
        message={(!location ? locationsError : null) ?? 'Tente novamente.'}
        onRetry={() => {
          void loadClients();
          void loadLocations();
        }}
      />
    );
  }
  if (!client || !location || location.clienteId !== client.id) {
    return <ErrorState title="Local não encontrado" message="Ele pode ter sido removido ou o link está incorreto." />;
  }

  // Salva nome e/ou endereço ao sair do campo, só do que mudou.
  async function handleSave() {
    const patch: { nome?: string; endereco?: string } = {};
    if (nome !== location!.nome) patch.nome = nome;
    if (endereco !== (location!.endereco ?? '')) patch.endereco = endereco;
    if (Object.keys(patch).length === 0) return;
    const result = await updateLocation(location!.id, patch);
    if (!result.ok) {
      setEditError(result.error);
      return;
    }
    setEditError(null);
    setNotice('Alterações salvas.');
  }

  async function handleToggleLocationActive() {
    const result = await setLocationActive(location!.id, !location!.ativo);
    if (!result.ok) {
      setEditError(result.error);
      return;
    }
    setEditError(null);
    setNotice(location!.ativo ? 'Local inativado.' : 'Local ativado.');
  }

  return (
    <div>
      <button onClick={() => router.push(`/clients/${client.id}`)} className="text-sm font-semibold text-slate-500 hover:text-navy-700 mb-4">
        ← Voltar a {client.nome}
      </button>

      <div className="bg-white border border-slate-200 rounded-2xl p-6 mb-5">
        <div className="flex flex-col items-start sm:flex-row justify-between gap-2 sm:gap-3 mb-4">
          <input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            onBlur={handleSave}
            className="text-lg sm:text-xl font-extrabold text-navy-900 border-b border-transparent focus:border-navy-700 outline-none w-full sm:flex-1 sm:min-w-[200px]"
          />
          <ActiveBadge ativo={location.ativo} />
        </div>
        {editError && <p role="alert" className="text-xs text-red-600 font-semibold mb-3">{editError}</p>}
        {notice && <p role="status" className="text-xs text-emerald-700 font-semibold mb-3">{notice}</p>}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <input
            value={endereco}
            onChange={(e) => setEndereco(e.target.value)}
            onBlur={handleSave}
            placeholder="Endereço não informado"
            aria-label="Endereço"
            className="text-sm text-slate-500 border-b border-transparent focus:border-navy-700 outline-none w-full sm:flex-1 sm:min-w-[240px]"
          />
          <button
            onClick={handleToggleLocationActive}
            className={`text-sm font-semibold ${location.ativo ? 'text-slate-500' : 'text-emerald-600'}`}
          >
            {location.ativo ? 'Inativar local' : 'Ativar local'}
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between mb-3">
        <h2 className="font-bold text-navy-900">Equipamentos</h2>
        <button onClick={() => setShowNewEquipment(true)} className="text-sm font-bold text-brandgreen-600">
          + Novo equipamento
        </button>
      </div>

      {(equipmentStatus === 'idle' || equipmentStatus === 'loading') && equipmentList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl">
          <LoadingState label="Carregando equipamentos..." />
        </div>
      ) : equipmentStatus === 'error' && equipmentList.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl">
          <ErrorState
            title="Não foi possível carregar os equipamentos"
            message={equipmentError ?? 'Tente novamente.'}
            onRetry={() => void loadEquipment()}
          />
        </div>
      ) : equipmentList.length === 0 ? (
        <div className="bg-white border-2 border-dashed border-slate-300 rounded-2xl p-8 text-center text-sm text-slate-400">
          Nenhum equipamento cadastrado para este local ainda.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <table className="hidden xl:table w-full text-sm table-fixed">
            <colgroup>
              <col className="w-[24%]" />
              <col className="w-[16%]" />
              <col className="w-[28%]" />
              <col className="w-[14%]" />
              <col className="w-[18%]" />
            </colgroup>
            <thead>
              <tr className="text-left text-slate-500 text-xs uppercase border-b border-slate-100">
                <th className="px-5 py-3">Nome</th>
                <th className="px-5 py-3">Tipo</th>
                <th className="px-5 py-3">Código QR</th>
                <th className="px-5 py-3">Status</th>
                <th className="px-5 py-3">Ações</th>
              </tr>
            </thead>
            <tbody>
              {equipmentList.map((eq) => (
                <EquipmentRow
                  key={eq.id}
                  eq={eq}
                  onReplaceQr={() => setQrTarget(eq)}
                  onToggle={async (ativo) => {
                    const result = await setEquipmentActive(eq.id, ativo);
                    if (!result.ok) setEditError(result.error);
                    else {
                      setEditError(null);
                      setNotice(ativo ? 'Equipamento ativado.' : 'Equipamento inativado.');
                    }
                  }}
                />
              ))}
            </tbody>
          </table>
          <div className="xl:hidden divide-y divide-slate-100">
            {equipmentList.map((eq) => (
              <div key={eq.id} className="p-4">
                <div className="flex items-start justify-between gap-3 mb-1.5">
                  <span className="font-semibold text-navy-900 truncate min-w-0">{eq.nome}</span>
                  <ActiveBadge ativo={eq.ativo} />
                </div>
                <div className="text-xs text-slate-500 mb-1">{eq.tipo ?? '—'}</div>
                <QrField qrCode={eq.qrCode} />
                <div className="flex items-center gap-4 mt-3">
                  <button
                    onClick={() => void setEquipmentActive(eq.id, !eq.ativo)}
                    className={`text-xs font-semibold ${eq.ativo ? 'text-slate-500' : 'text-emerald-600'}`}
                  >
                    {eq.ativo ? 'Inativar' : 'Ativar'}
                  </button>
                  <button onClick={() => setQrTarget(eq)} className="text-xs font-semibold text-navy-700">
                    Trocar QR
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showNewEquipment && (
        <NewEquipmentModal
          localId={location.id}
          onClose={() => setShowNewEquipment(false)}
          onCreate={createEquipment}
          onCreated={() => setNotice('Equipamento criado.')}
        />
      )}

      {qrTarget && (
        <ReplaceQrModal
          eq={qrTarget}
          onClose={() => setQrTarget(null)}
          onReplace={assignEquipmentQrCode}
          onReplaced={() => setNotice('QR do equipamento trocado. A etiqueta antiga não vale mais.')}
        />
      )}
    </div>
  );
}

function QrField({ qrCode }: { qrCode: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(qrCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      return;
    }
  }

  return (
    <div>
      <QrCodeImage value={qrCode} label="equipamento" />
      <div className="flex items-center gap-2">
        <code className="w-full border border-slate-200 rounded-lg px-2 py-1 text-xs font-mono bg-slate-50 truncate">{qrCode}</code>
        <button type="button" onClick={() => void handleCopy()} className="shrink-0 text-[11px] font-bold text-navy-700">
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
    </div>
  );
}

function EquipmentRow({
  eq,
  onToggle,
  onReplaceQr,
}: {
  eq: { id: string; nome: string; tipo?: string; qrCode: string; ativo: boolean };
  onToggle: (ativo: boolean) => void | Promise<void>;
  onReplaceQr: () => void;
}) {
  return (
    <tr className="border-b border-slate-50 last:border-0 hover:bg-slate-50 align-top">
      <td className="px-5 py-3 font-semibold text-navy-900 truncate">{eq.nome}</td>
      <td className="px-5 py-3 text-slate-600 truncate">{eq.tipo ?? '—'}</td>
      <td className="px-5 py-3">
        <QrField qrCode={eq.qrCode} />
      </td>
      <td className="px-5 py-3">
        <ActiveBadge ativo={eq.ativo} />
      </td>
      <td className="px-5 py-3">
        <div className="flex flex-col items-start gap-2">
          <button
            onClick={() => void onToggle(!eq.ativo)}
            className={`text-xs font-semibold ${eq.ativo ? 'text-slate-500' : 'text-emerald-600'}`}
          >
            {eq.ativo ? 'Inativar' : 'Ativar'}
          </button>
          <button onClick={onReplaceQr} className="text-xs font-semibold text-navy-700">
            Trocar QR
          </button>
        </div>
      </td>
    </tr>
  );
}

function ReplaceQrModal({
  eq,
  onClose,
  onReplace,
  onReplaced,
}: {
  eq: { id: string; nome: string; qrCode: string };
  onClose: () => void;
  onReplace: (id: string, qrCode: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  onReplaced?: () => void;
}) {
  const [qrCode, setQrCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    const result = await onReplace(eq.id, qrCode);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onReplaced?.();
    onClose();
  }

  return (
    <Modal title={`Trocar QR · ${eq.nome}`} onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <Field label="Código atual">
          <code className="block w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-mono bg-slate-50 truncate">{eq.qrCode}</code>
        </Field>
        <Field label="Novo código QR" required>
          <input
            value={qrCode}
            onChange={(e) => setQrCode(e.target.value)}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono"
            maxLength={255}
            required
            autoFocus
          />
        </Field>
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-4">
          O código atual deixará de funcionar. A etiqueta antiga não poderá mais ser usada para confirmar este equipamento.
        </p>
        {error && <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-lg px-3 py-2 mb-3">{error}</div>}
        <button type="submit" disabled={loading || !qrCode.trim()} className="w-full bg-brandgreen-600 text-white rounded-xl py-2.5 font-bold mt-1 disabled:opacity-60">
          {loading ? 'Trocando...' : 'Trocar QR'}
        </button>
      </form>
    </Modal>
  );
}

function NewEquipmentModal({
  localId,
  onClose,
  onCreate,
  onCreated,
}: {
  localId: string;
  onClose: () => void;
  onCreate: (
    localId: string,
    nome: string,
    tipo?: string
  ) => Promise<{ ok: true; id: string } | { ok: false; error: string }>;
  onCreated?: () => void;
}) {
  const [nome, setNome] = useState('');
  const [tipo, setTipo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    const result = await onCreate(localId, nome, tipo || undefined);
    setLoading(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onCreated?.();
    onClose();
  }

  return (
    <Modal title="Novo equipamento" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <Field label="Nome" required>
          <input value={nome} onChange={(e) => setNome(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" required autoFocus />
        </Field>
        <Field label="Tipo (opcional)">
          <input value={tipo} onChange={(e) => setTipo(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" placeholder="Compressor, painel elétrico, veículo..." />
        </Field>
        <p className="text-xs text-slate-500 mb-4">O sistema gera o QR Code automaticamente após o cadastro.</p>
        {error && <div className="bg-red-50 border border-red-200 text-red-700 text-xs font-semibold rounded-lg px-3 py-2 mb-3">{error}</div>}
        <button type="submit" disabled={loading} className="w-full bg-brandgreen-600 text-white rounded-xl py-2.5 font-bold mt-1 disabled:opacity-60">
          {loading ? 'Criando...' : 'Criar equipamento'}
        </button>
      </form>
    </Modal>
  );
}
