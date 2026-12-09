'use client';

import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type {
  AccessRequest,
  Answer,
  AuditEvent,
  Client,
  Criticidade,
  Equipment,
  Geolocalizacao,
  Inspection,
  InspectionModel,
  Location,
  ModelItem,
  ModelSection,
  NonConformityStatus,
  Priority,
  SyncQueueItem,
  User,
  UserRole,
  UserStatus,
} from '@/types';
import { isAnswerFilled } from '@/types';
import {
  MOCK_ACCESS_REQUESTS,
  MOCK_CLIENTS,
  MOCK_EQUIPMENT,
  MOCK_AUDIT_EVENTS,
  MOCK_INSPECTIONS,
  MOCK_LOCATIONS,
  MOCK_MODELS,
  MOCK_USERS,
} from '@/data/mock-data';
import {
  changePassword as apiChangePassword,
  login as apiLogin,
  logout as apiLogout,
  refresh as apiRefresh,
} from '@/lib/auth-api';
import * as clientsApi from '@/lib/clients-api';
import * as locationsApi from '@/lib/locations-api';
import * as equipmentApi from '@/lib/equipment-api';
import * as usersApi from '@/lib/users-api';
import * as modelsApi from '@/lib/models-api';
import type { NewModelInput } from '@/lib/models-api';
import * as sectionsApi from '@/lib/sections-api';
import * as itemsApi from '@/lib/items-api';
import { isApiUuid } from '@/lib/api-id';
import { applyItemPatch, missingEvidence, missingObservation } from '@/lib/item-rules';
import { blockingIssues, validateModel } from '@/lib/model-validation';
import { activeTechnicians as listAssignable, assignBlockedReason, reassignBlockedReason } from '@/lib/technician-rules';
import { buildCancellation, cancelBlockedReason, validateJustification } from '@/lib/cancel-rules';
import { validateSchedule } from '@/lib/schedule-rules';
import { discardNewVersion, hasUnpublishedChanges, isLocked, markPublished, startNewVersion } from '@/lib/model-versions';
import { moveSection as moveSectionInList, nextDisplayOrder, normalizeSectionOrder, type MoveDirection } from '@/lib/section-order';
import * as inspectionsApi from '@/lib/inspections-api';
import { ApiError, NetworkError } from '@/lib/http';
import { getRefreshToken, onRefresh, onUnauthorized, setAuthToken, setRefreshToken } from '@/lib/auth-token';

/** Erro de API/rede vira mensagem amigável — mesmo contrato usado pelo login (ver #131/#132). */
function toErrorResult(error: unknown, fallback: string): { ok: false; error: string; code?: string } {
  if (error instanceof ApiError) {
    return error.code
      ? { ok: false, error: error.message, code: error.code }
      : { ok: false, error: error.message };
  }
  if (error instanceof NetworkError) return { ok: false, error: error.message };
  return { ok: false, error: fallback };
}

type Result = { ok: true } | { ok: false; error: string; code?: string };
type ResultWithId = { ok: true; id: string } | { ok: false; error: string; code?: string };

interface AppState {
  // --- sessão (UC-01) ---
  currentUser: User | null;
  /**
   * `mustChangePassword`: primeiro acesso — a senha foi aceita, mas a sessão NÃO é aberta
   * (currentUser fica null) até `completeFirstAccess` redefinir a senha.
   */
  login: (email: string, senha: string) => Promise<Result & { mustChangePassword?: boolean }>;
  /** Primeiro acesso: troca a senha provisória pela nova e abre a sessão. */
  completeFirstAccess: (senhaAtual: string, novaSenha: string) => Promise<Result>;
  /** Descarta a sessão parcial do primeiro acesso (usuário desistiu de redefinir). */
  cancelFirstAccess: () => void;
  /** `remote: false` só limpa a sessão local (ex.: token já expirado/inválido). */
  logout: (options?: { remote?: boolean }) => void;
  /**
   * RN-007: nunca revela se o e-mail existe — sempre retorna ok (após validar o
   * comprimento mínimo). A redefinição real fica na API; esta ação não grava
   * senha no cliente.
   */
  resetPassword: (email: string, novaSenha: string) => Result;

  clients: Client[];
  /** Carga da lista de clientes pela API (telas /clients e /schedule). */
  clientsStatus: 'idle' | 'loading' | 'ready' | 'error';
  clientsError: string | null;
  loadClients: () => Promise<void>;
  locations: Location[];
  /** Carga da lista de locais pela API (telas de clientes, local e agenda). */
  locationsStatus: 'idle' | 'loading' | 'ready' | 'error';
  locationsError: string | null;
  loadLocations: () => Promise<void>;
  equipment: Equipment[];
  /** Carga da lista de equipamentos pela API (tela /equipment e detalhe do local). */
  equipmentStatus: 'idle' | 'loading' | 'ready' | 'error';
  equipmentError: string | null;
  loadEquipment: () => Promise<void>;
  users: User[];
  /** Carga da lista de usuários pela API (tela /users). */
  usersStatus: 'idle' | 'loading' | 'ready' | 'error';
  usersError: string | null;
  loadUsers: () => Promise<void>;
  /**
   * As listagens paginadas buscam só uma página; estas ações levam os itens
   * dela para o store (por id), para editar/mudar status usar o `version` mais recente.
   */
  mergeUsers: (items: User[]) => void;
  /**
   * Técnicos ativos para o seletor de atribuição (RN-027). `unavailable` = o perfil
   * não pode listar usuários na API (hoje só ADMIN pode), e o seletor explica isso.
   */
  techniciansStatus: 'idle' | 'loading' | 'ready' | 'error' | 'unavailable';
  techniciansError: string | null;
  loadTechnicians: () => Promise<void>;
  mergeClients: (items: Client[]) => void;
  mergeLocations: (items: Location[]) => void;
  mergeEquipment: (items: Equipment[]) => void;
  models: InspectionModel[];
  /** Catálogo de modelos persistidos na API. */
  modelsStatus: 'idle' | 'loading' | 'ready' | 'error';
  modelsError: string | null;
  loadModels: () => Promise<void>;
  inspections: Inspection[];
  /** Busca uma inspeção persistida ao abrir um link direto. */
  loadInspection: (id: string) => Promise<void>;
  auditEvents: AuditEvent[];
  accessRequests: AccessRequest[];
  syncQueue: SyncQueueItem[];
  lastSyncAt: string | null;
  syncing: boolean;

  // --- solicitação de acesso (tela "Solicitar acesso" + aprovação em /users) ---
  requestAccess: (
    nome: string,
    email: string,
    role: Extract<UserRole, 'ADMIN' | 'SUPERVISOR'>,
    justificativa?: string
  ) => ResultWithId;
  approveAccessRequest: (requestId: string, senha: string) => Promise<Result>;
  rejectAccessRequest: (requestId: string) => void;

  // --- cadastros: clientes/locais (05 - Perfis, RN-009/013) — integrados à API (#133) ---
  createClient: (nome: string, cnpj: string) => Promise<ResultWithId>;
  updateClient: (id: string, patch: Partial<Pick<Client, 'nome' | 'cnpj'>>) => Promise<Result>;
  setClientActive: (id: string, ativo: boolean) => Promise<Result>;

  createLocation: (clienteId: string, nome: string, endereco: string) => Promise<ResultWithId>;
  updateLocation: (id: string, patch: Partial<Pick<Location, 'nome' | 'endereco'>>) => Promise<Result>;
  setLocationActive: (id: string, ativo: boolean) => Promise<Result>;

  // --- cadastro de equipamentos (RN-010/011/013) — integrado à API ---
  createEquipment: (localId: string, nome: string, tipo?: string) => Promise<ResultWithId>;
  updateEquipment: (id: string, patch: Partial<Pick<Equipment, 'nome' | 'tipo'>>) => Promise<Result>;
  setEquipmentActive: (id: string, ativo: boolean) => Promise<Result>;

  // --- cadastro de usuários (RN-001/002/003/007) — integrado à API (#133) ---
  createUser: (nome: string, email: string, role: UserRole, senha: string) => Promise<ResultWithId>;
  updateUser: (id: string, patch: Partial<Pick<User, 'nome' | 'email' | 'role'>>) => Promise<Result>;
  setUserStatus: (id: string, status: UserStatus) => Promise<Result>;

  // --- modelos (UC-04, UC-05) — meta + seções/itens via API quando há draftVersionId ---
  createDraftModel: (input: NewModelInput) => Promise<ResultWithId>;
  /** Carrega um modelo pela API (link direto/refresh no construtor). */
  loadModel: (modelId: string) => Promise<void>;
  /** Estado da última carga por id (`loadModel`). */
  modelLoad: { id: string | null; status: 'idle' | 'loading' | 'ready' | 'error' | 'not-found'; error: string | null };
  /** Salva título/categoria/descrição do rascunho na API (RN-018: edição livre em rascunho). */
  saveModelMeta: (
    modelId: string,
    patch: Partial<Pick<InspectionModel, 'title' | 'description' | 'category'>>
  ) => Promise<Result>;
  saveModel: (modelId: string) => Promise<Result>;
  updateModelMeta: (modelId: string, patch: Partial<Pick<InspectionModel, 'title' | 'description' | 'category'>>) => void;
  addSection: (modelId: string) => Promise<Result>;
  removeSection: (modelId: string, sectionId: string) => void;
  /** RN-017: sobe/desce a seção e renumera a ordem (0, 1, 2…, única na versão). */
  moveSection: (modelId: string, sectionId: string, direction: MoveDirection) => Promise<Result>;
  updateSectionTitle: (modelId: string, sectionId: string, title: string) => void;
  addItem: (modelId: string, sectionId: string) => Promise<Result>;
  removeItem: (modelId: string, sectionId: string, itemId: string) => void;
  updateItem: (modelId: string, sectionId: string, itemId: string, patch: Partial<ModelItem>) => Promise<Result>;
  publishModel: (modelId: string) => Promise<Result>;
  /** RN-020: alterar um modelo publicado = começar uma nova versão (a publicada fica intacta). */
  startNewModelVersion: (modelId: string) => void;
  /** Descarta as alterações da nova versão e volta à publicada. */
  discardNewModelVersion: (modelId: string) => void;

  // --- agendamento (UC-06) ---
  scheduleInspection: (input: {
    modeloId: string;
    clienteId: string;
    localId: string;
    equipamentoId?: string;
    tecnicoId: string;
    prioridade: Priority;
    dataPrevista: string;
    orientacoes?: string;
  }) => Promise<ResultWithId>;

  // --- revisão (UC-16, UC-17) — integrada à API (#135) ---
  startReview: (inspectionId: string) => Promise<Result>;
  approveInspection: (inspectionId: string, comentario?: string) => Promise<Result>;
  rejectInspection: (inspectionId: string, motivo: string) => Promise<Result>;
  returnForCorrection: (inspectionId: string, comentario: string) => Promise<Result>;
  /** Hidrata stub local a partir da fila (review-queue → detail sem item no store). */
  ensureInspectionFromReviewQueue: (item: import('@/lib/inspections-api').ReviewQueueItem) => void;
  /**
   * Cancela com justificativa (RN-029); aprovada não cancela pelo fluxo comum (RN-030).
   * Registra usuário, data e justificativa. Ainda só na tela: o backend não tem endpoint de cancelar.
   */
  cancelInspection: (inspectionId: string, justificativa: string) => Promise<Result>;
  /** Troca o técnico de uma inspeção atribuída ou em rascunho; só técnico ativo recebe (RN-027). */
  reassignInspection: (inspectionId: string, tecnicoId: string) => Promise<Result>;

  // --- não conformidades — integradas à API (#135) ---
  resolveNonConformity: (inspectionId: string, itemId: string, status: NonConformityStatus) => Promise<Result>;

  // --- responder checklist (UC-11, UC-12) ---
  saveAnswer: (inspectionId: string, itemId: string, patch: Partial<Answer>) => void;
  saveNonConformity: (
    inspectionId: string,
    itemId: string,
    patch: Partial<{ titulo: string; descricao: string; criticidade: Criticidade; evidenceCount: number; photos: string[] }>
  ) => void;
  submitInspection: (inspectionId: string) => Promise<Result>;
  saveGeolocation: (inspectionId: string, geo: { lat: number; lng: number }) => void;
  confirmEquipmentQr: (inspectionId: string, qrCode: string) => Result;

  // --- sincronização offline: envia à API o que está na fila (#135) ---
  syncNow: () => Promise<Result>;
}

function newId(prefix: string) {
  return `${prefix}-${Math.floor(1000 + Math.random() * 9000)}`;
}

/** Substitui (ou acrescenta) itens pelo id, mantendo a ordem dos que já existem. */
function upsertById<T extends { id: string }>(current: T[], incoming: T[]): T[] {
  const byId = new Map(incoming.map((item) => [item.id, item]));
  const merged = current.map((item) => byId.get(item.id) ?? item);
  const known = new Set(current.map((item) => item.id));
  return [...merged, ...incoming.filter((item) => !known.has(item.id))];
}

/** Limites do modelo de inspeção na API (título 160, categoria 100, descrição 1000). */
const MODEL_TITLE_MAX = 160;
const MODEL_CATEGORY_MAX = 100;
const MODEL_DESCRIPTION_MAX = 1000;

/** Valida título/categoria/descrição do modelo; devolve a mensagem do 1º problema (ou null). */
function validateModelMeta(
  meta: { title?: string; category?: string; description?: string },
  required: { requireTitle: boolean; requireCategory: boolean }
): string | null {
  if (required.requireTitle && !meta.title) return 'Informe o título do modelo.';
  if (required.requireCategory && !meta.category) return 'Informe a categoria do modelo.';
  if (meta.title && meta.title.length > MODEL_TITLE_MAX) return `O título deve ter no máximo ${MODEL_TITLE_MAX} caracteres.`;
  if (meta.category && meta.category.length > MODEL_CATEGORY_MAX) {
    return `A categoria deve ter no máximo ${MODEL_CATEGORY_MAX} caracteres.`;
  }
  if (meta.description && meta.description.length > MODEL_DESCRIPTION_MAX) {
    return `A descrição deve ter no máximo ${MODEL_DESCRIPTION_MAX} caracteres.`;
  }
  return null;
}

const UNKNOWN_FALLBACK = 'Técnico não encontrado. Recarregue a lista de técnicos e tente de novo.';

/** Mínimo exigido pela API para a senha de um novo usuário. */
const MIN_PASSWORD_LENGTH = 8;

function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

// Next.js renderiza componentes 'use client' no servidor (Node) antes de
// hidratar no navegador — nesse contexto `sessionStorage` não existe.
// Sem esse guard, o middleware de persistência nem anexa `store.persist`
// durante o SSR, e o Shell (que consulta `useAppStore.persist.hasHydrated()`)
// quebra a cada requisição. Um storage no-op no servidor mantém a API
// consistente; no navegador, o `sessionStorage` real assume normalmente.
const noopStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};
const sessionOrNoopStorage = () => (typeof window !== 'undefined' ? window.sessionStorage : noopStorage);

// A sessão (currentUser) é persistida na sessionStorage do navegador só para
// sobreviver a um refresh/link direto durante a demonstração — não é o
// mecanismo de sessão real (isso é responsabilidade da API/JWT + Secure
// Store no mobile, RNF de arquitetura). Todo o resto do estado é mock em
// memória, recriado a cada carregamento.
export const useAppStore = create<AppState>()(
  persist(
    (set, get) => {
  // RN-086: alterações críticas registram usuário, data, ação e entidade.
  function pushAudit(action: string, entity: string, entityId?: string, details?: string) {
    const event: AuditEvent = {
      id: newId('aud'),
      timestamp: new Date().toISOString(),
      userNome: get().currentUser?.nome ?? 'Sistema',
      action,
      entity,
      entityId,
      details,
    };
    set((s) => ({ auditEvents: [event, ...s.auditEvents] }));
  }

  const replaceInspection = (inspection: Inspection) =>
    set((s) => ({ inspections: s.inspections.map((i) => (i.id === inspection.id ? inspection : i)) }));
  const replaceModel = (model: InspectionModel) =>
    set((s) => ({ models: s.models.map((m) => (m.id === model.id ? model : m)) }));

  // Edição concorrente (409 VERSION_CONFLICT): recarrega para a tela mostrar o
  // estado atual e o `version` certo na próxima tentativa.
  async function reloadOnVersionConflict(error: unknown) {
    if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
      await get().loadUsers();
    }
  }

  // Mesma ideia para clientes (409 VERSION_CONFLICT).
  async function reloadClientsOnVersionConflict(error: unknown) {
    if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
      await get().loadClients();
    }
  }

  // Mesma ideia para locais (409 VERSION_CONFLICT).
  async function reloadLocationsOnVersionConflict(error: unknown) {
    if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
      await get().loadLocations();
    }
  }

  // Mesma ideia para equipamentos (409 VERSION_CONFLICT).
  async function reloadEquipmentOnVersionConflict(error: unknown) {
    if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
      await get().loadEquipment();
    }
  }

  // Compartilhada por createUser e approveAccessRequest — evita duplicar as
  // validações de cadastro central de usuários (03 - Problema: duplicidade).
  // Integrado à API (#133) — ver src/lib/users-api.ts para o contrato assumido.
  async function createUserInternal(nome: string, email: string, role: UserRole, senha: string): Promise<ResultWithId> {
    if (!nome.trim()) return { ok: false, error: 'Informe o nome do usuário.' };
    const normalized = email.trim().toLowerCase();
    if (!isValidEmail(normalized)) return { ok: false, error: 'Informe um e-mail válido.' };
    // Confere localmente contra o cadastro já carregado — só evita um
    // round-trip óbvio; quem decide de fato é a API.
    const duplicate = get().users.some((u) => u.email.toLowerCase() === normalized);
    if (duplicate) return { ok: false, error: 'Já existe um usuário com esse e-mail.' };
    if (!senha.trim()) return { ok: false, error: 'Defina uma senha inicial.' };
    if (senha.length < MIN_PASSWORD_LENGTH) {
      return { ok: false, error: `A senha inicial deve ter ao menos ${MIN_PASSWORD_LENGTH} caracteres.` };
    }

    let user: User;
    try {
      user = await usersApi.createUser(nome.trim(), normalized, role, senha);
    } catch (error) {
      return toErrorResult(error, 'Não foi possível criar o usuário. Tente novamente.');
    }

    set((s) => ({ users: [...s.users, user] }));
    return { ok: true, id: user.id };
  }

  return {
    currentUser: null,
    clients: MOCK_CLIENTS,
    clientsStatus: 'idle',
    clientsError: null,
    locations: MOCK_LOCATIONS,
    locationsStatus: 'idle',
    locationsError: null,
    equipment: MOCK_EQUIPMENT,
    equipmentStatus: 'idle',
    equipmentError: null,
    users: MOCK_USERS,
    usersStatus: 'idle',
    usersError: null,
    techniciansStatus: 'idle',
    techniciansError: null,
    models: MOCK_MODELS,
    modelsStatus: 'idle',
    modelsError: null,
    modelLoad: { id: null, status: 'idle', error: null },
    inspections: MOCK_INSPECTIONS,
    auditEvents: MOCK_AUDIT_EVENTS,
    accessRequests: MOCK_ACCESS_REQUESTS,
    syncQueue: [],
    lastSyncAt: null,
    syncing: false,

    // RN-001: só usuários ativos autenticam. Resposta genérica para
    // credenciais inválidas — não revela qual campo está incorreto (UC-01).
    // RN-003: quem decide autorização de fato é a API — os checks de
    // status/perfil aqui só evitam abrir o painel para quem a API já
    // autenticou mas não deveria estar nele (ex.: TECHNICIAN).
    login: async (email, senha) => {
      const normalized = email.trim().toLowerCase();
      if (!isValidEmail(normalized)) return { ok: false, error: 'Informe um e-mail válido.' };
      if (!senha.trim()) return { ok: false, error: 'Informe sua senha.' };

      let token: string;
      let refreshToken: string;
      let user: User;
      let mustChangePassword: boolean;
      try {
        const response = await apiLogin(normalized, senha);
        token = response.token;
        refreshToken = response.refreshToken;
        user = response.user;
        mustChangePassword = response.mustChangePassword;
      } catch (error) {
        if (error instanceof ApiError) {
          return { ok: false, error: error.status === 401 ? 'E-mail ou senha inválidos.' : error.message };
        }
        if (error instanceof NetworkError) return { ok: false, error: error.message };
        return { ok: false, error: 'Não foi possível entrar. Tente novamente.' };
      }

      if (user.status !== 'ATIVO') {
        return { ok: false, error: 'Este usuário está inativo ou bloqueado. Procure um administrador.' };
      }
      if (user.role !== 'ADMIN' && user.role !== 'SUPERVISOR') {
        return { ok: false, error: 'Este perfil não tem acesso à interface administrativa web.' };
      }
      setAuthToken(token);
      setRefreshToken(refreshToken);
      if (mustChangePassword) {
        // Primeiro acesso: guarda só os tokens (necessários para chamar a troca de senha).
        // Sem currentUser, o Shell não libera nenhuma rota protegida.
        return { ok: true, mustChangePassword: true };
      }
      set({ currentUser: user });
      pushAudit('ACESSOU', 'Sessão', user.id, 'Login no painel administrativo');
      return { ok: true };
    },

    completeFirstAccess: async (senhaAtual, novaSenha) => {
      if (novaSenha.length < 8) return { ok: false, error: 'A nova senha deve ter ao menos 8 caracteres.' };
      let response;
      try {
        response = await apiChangePassword(senhaAtual, novaSenha);
      } catch (error) {
        return toErrorResult(error, 'Não foi possível redefinir a senha. Tente novamente.');
      }
      setAuthToken(response.token);
      setRefreshToken(response.refreshToken);
      set({ currentUser: response.user });
      pushAudit('ACESSOU', 'Sessão', response.user.id, 'Primeiro acesso: senha redefinida');
      return { ok: true };
    },

    cancelFirstAccess: () => {
      const refreshToken = getRefreshToken();
      if (refreshToken) apiLogout(refreshToken).catch(() => {});
      setAuthToken(null);
      setRefreshToken(null);
    },

    logout: ({ remote = true } = {}) => {
      const user = get().currentUser;
      if (user) pushAudit('SAIU', 'Sessão', user.id, 'Logout do painel administrativo');
      const refreshToken = getRefreshToken();
      // Revoga o refresh token na API. A chamada lê o access token de forma
      // síncrona ao ser disparada, antes de a sessão local ser limpa abaixo.
      // Falha de rede/API não impede o logout local (fire-and-forget).
      if (remote && refreshToken) {
        apiLogout(refreshToken).catch(() => {});
      }
      setAuthToken(null);
      setRefreshToken(null);
      set({ currentUser: null });
    },

    // RN-007: resposta sempre ok (sem enumerar e-mail). Sem mutação local de
    // credenciais — reset real é responsabilidade da API (fora deste PBI).
    resetPassword: (_email, novaSenha) => {
      if (novaSenha.trim().length < 6) {
        return { ok: false, error: 'A nova senha deve ter ao menos 6 caracteres.' };
      }
      return { ok: true };
    },

    // RN-009: todo local pertence a um cliente. RN-013: inativação, nunca exclusão física.
    // Integrado à API (#133) — ver src/lib/clients-api.ts para o contrato assumido.
    createClient: async (nome, cnpj) => {
      if (!cnpj.trim()) return { ok: false, error: 'Informe o CNPJ.' };
      if (!nome.trim()) return { ok: false, error: 'Informe o nome do cliente.' };
      let client: Client;
      try {
        client = await clientsApi.createClient(nome.trim(), cnpj.trim());
      } catch (error) {
        return toErrorResult(error, 'Não foi possível criar o cliente. Tente novamente.');
      }
      set((s) => ({ clients: [...s.clients, client] }));
      pushAudit('CRIOU', 'Cliente', client.id, nome.trim());
      return { ok: true, id: client.id };
    },
    updateClient: async (id, patch) => {
      if (patch.nome !== undefined && !patch.nome.trim()) return { ok: false, error: 'Informe o nome do cliente.' };
      const version = get().clients.find((c) => c.id === id)?.version;
      if (version === undefined) return { ok: false, error: 'Recarregue a lista de clientes e tente de novo.' };
      let client: Client;
      try {
        client = await clientsApi.updateClient(
          id,
          { nome: patch.nome?.trim(), cnpj: patch.cnpj?.trim() },
          version
        );
      } catch (error) {
        await reloadClientsOnVersionConflict(error);
        return toErrorResult(error, 'Não foi possível salvar as alterações. Tente novamente.');
      }
      set((s) => ({ clients: s.clients.map((c) => (c.id === id ? client : c)) }));
      pushAudit('ATUALIZOU', 'Cliente', id);
      return { ok: true };
    },
    setClientActive: async (id, ativo) => {
      const version = get().clients.find((c) => c.id === id)?.version;
      if (version === undefined) return { ok: false, error: 'Recarregue a lista de clientes e tente de novo.' };
      let client: Client;
      try {
        client = await clientsApi.setClientActive(id, ativo, version);
      } catch (error) {
        await reloadClientsOnVersionConflict(error);
        return toErrorResult(error, 'Não foi possível alterar o status do cliente. Tente novamente.');
      }
      set((s) => ({ clients: s.clients.map((c) => (c.id === id ? client : c)) }));
      pushAudit(ativo ? 'ATIVOU' : 'INATIVOU', 'Cliente', id);
      return { ok: true };
    },

    // Local = "site" na API; sempre criado sob um cliente (RN-009).
    createLocation: async (clienteId, nome, endereco) => {
      const client = get().clients.find((c) => c.id === clienteId);
      if (!client) return { ok: false, error: 'Cliente não encontrado (RN-009).' };
      if (!nome.trim()) return { ok: false, error: 'Informe o nome do local.' };
      if (!endereco.trim()) return { ok: false, error: 'Informe o endereço do local.' };
      let location: Location;
      try {
        location = await locationsApi.createLocation(clienteId, nome.trim(), endereco.trim());
      } catch (error) {
        return toErrorResult(error, 'Não foi possível criar o local. Tente novamente.');
      }
      set((s) => ({ locations: [...s.locations, location] }));
      pushAudit('CRIOU', 'Local', location.id, `${nome.trim()} · ${client.nome}`);
      return { ok: true, id: location.id };
    },
    updateLocation: async (id, patch) => {
      if (patch.nome !== undefined && !patch.nome.trim()) return { ok: false, error: 'Informe o nome do local.' };
      const version = get().locations.find((l) => l.id === id)?.version;
      if (version === undefined) return { ok: false, error: 'Recarregue a lista de locais e tente de novo.' };
      let location: Location;
      try {
        location = await locationsApi.updateLocation(
          id,
          { nome: patch.nome?.trim(), endereco: patch.endereco?.trim() },
          version
        );
      } catch (error) {
        await reloadLocationsOnVersionConflict(error);
        return toErrorResult(error, 'Não foi possível salvar as alterações. Tente novamente.');
      }
      set((s) => ({ locations: s.locations.map((l) => (l.id === id ? location : l)) }));
      pushAudit('ATUALIZOU', 'Local', id);
      return { ok: true };
    },
    setLocationActive: async (id, ativo) => {
      const version = get().locations.find((l) => l.id === id)?.version;
      if (version === undefined) return { ok: false, error: 'Recarregue a lista de locais e tente de novo.' };
      let location: Location;
      try {
        location = await locationsApi.setLocationActive(id, ativo, version);
      } catch (error) {
        await reloadLocationsOnVersionConflict(error);
        return toErrorResult(error, 'Não foi possível alterar o status do local. Tente novamente.');
      }
      set((s) => ({ locations: s.locations.map((l) => (l.id === id ? location : l)) }));
      pushAudit(ativo ? 'ATIVOU' : 'INATIVOU', 'Local', id);
      return { ok: true };
    },

    // RN-010: todo equipamento pertence a um local. RN-011: QR único (API).
    createEquipment: async (localId, nome, tipo) => {
      const location = get().locations.find((l) => l.id === localId);
      if (!location) return { ok: false, error: 'Local não encontrado (RN-010).' };
      if (!nome.trim()) return { ok: false, error: 'Informe o nome do equipamento.' };
      let equipment: Equipment;
      try {
        equipment = await equipmentApi.createEquipment(localId, nome.trim(), tipo?.trim() || undefined);
      } catch (error) {
        return toErrorResult(error, 'Não foi possível criar o equipamento. Tente novamente.');
      }
      set((s) => ({ equipment: [...s.equipment, equipment] }));
      pushAudit('CRIOU', 'Equipamento', equipment.id, `${equipment.nome} · QR ${equipment.qrCode}`);
      return { ok: true, id: equipment.id };
    },
    updateEquipment: async (id, patch) => {
      if (patch.nome !== undefined && !patch.nome.trim()) return { ok: false, error: 'Informe o nome do equipamento.' };
      const version = get().equipment.find((e) => e.id === id)?.version;
      if (version === undefined) return { ok: false, error: 'Recarregue a lista de equipamentos e tente de novo.' };
      let equipment: Equipment;
      try {
        equipment = await equipmentApi.updateEquipment(id, patch, version);
      } catch (error) {
        await reloadEquipmentOnVersionConflict(error);
        return toErrorResult(error, 'Não foi possível salvar as alterações. Tente novamente.');
      }
      set((s) => ({ equipment: s.equipment.map((e) => (e.id === id ? equipment : e)) }));
      pushAudit('ATUALIZOU', 'Equipamento', id);
      return { ok: true };
    },
    setEquipmentActive: async (id, ativo) => {
      const version = get().equipment.find((e) => e.id === id)?.version;
      if (version === undefined) return { ok: false, error: 'Recarregue a lista de equipamentos e tente de novo.' };
      let equipment: Equipment;
      try {
        equipment = await equipmentApi.setEquipmentActive(id, ativo, version);
      } catch (error) {
        await reloadEquipmentOnVersionConflict(error);
        return toErrorResult(error, 'Não foi possível alterar o status do equipamento. Tente novamente.');
      }
      set((s) => ({ equipment: s.equipment.map((e) => (e.id === id ? equipment : e)) }));
      pushAudit(ativo ? 'ATIVOU' : 'INATIVOU', 'Equipamento', id);
      return { ok: true };
    },

    // Substitui a lista pelo cadastro real da API. Até a carga terminar a tela
    // mostra loading — nunca os dados de exemplo.
    loadClients: async () => {
      // Só mostra loading na primeira carga; recargas (ex.: após conflito) são silenciosas.
      if (get().clientsStatus !== 'ready') set({ clientsStatus: 'loading', clientsError: null });
      try {
        const clients = await clientsApi.listClients();
        set({ clients, clientsStatus: 'ready', clientsError: null });
      } catch (error) {
        const { error: message } = toErrorResult(error, 'Não foi possível carregar os clientes. Tente novamente.');
        set({ clientsStatus: 'error', clientsError: message });
      }
    },

    mergeUsers: (items) => set((s) => ({ users: upsertById(s.users, items) })),
    mergeClients: (items) => set((s) => ({ clients: upsertById(s.clients, items) })),
    mergeLocations: (items) => set((s) => ({ locations: upsertById(s.locations, items) })),
    mergeEquipment: (items) => set((s) => ({ equipment: upsertById(s.equipment, items) })),

    loadLocations: async () => {
      // Só mostra loading na primeira carga; recargas (ex.: após conflito) são silenciosas.
      if (get().locationsStatus !== 'ready') set({ locationsStatus: 'loading', locationsError: null });
      try {
        const locations = await locationsApi.listLocations();
        set({ locations, locationsStatus: 'ready', locationsError: null });
      } catch (error) {
        const { error: message } = toErrorResult(error, 'Não foi possível carregar os locais. Tente novamente.');
        set({ locationsStatus: 'error', locationsError: message });
      }
    },

    // Substitui a lista pelo cadastro real da API. Até a carga terminar a tela
    // /equipment mostra loading — nunca os dados de exemplo.
    loadEquipment: async () => {
      if (get().equipmentStatus !== 'ready') set({ equipmentStatus: 'loading', equipmentError: null });
      try {
        const equipment = await equipmentApi.listEquipment();
        set({ equipment, equipmentStatus: 'ready', equipmentError: null });
      } catch (error) {
        const { error: message } = toErrorResult(error, 'Não foi possível carregar os equipamentos. Tente novamente.');
        set({ equipmentStatus: 'error', equipmentError: message });
      }
    },

    // Substitui a lista pelo cadastro real da API (somente ADMIN). Até a carga
    // terminar, a tela /users mostra loading — nunca os dados de exemplo.
    loadTechnicians: async () => {
      if (get().techniciansStatus !== 'ready') set({ techniciansStatus: 'loading', techniciansError: null });
      try {
        const technicians = await usersApi.listActiveTechnicians();
        // Entram na lista de usuários (por id), para os nomes aparecerem nas inspeções.
        set((s) => ({ users: upsertById(s.users, technicians), techniciansStatus: 'ready', techniciansError: null }));
      } catch (error) {
        // Só ADMIN lista usuários na API: para os outros perfis isso não é falha, é limitação do acesso.
        if (error instanceof ApiError && error.status === 403) {
          set({
            techniciansStatus: 'unavailable',
            techniciansError:
              'Seu perfil não pode listar técnicos pela API. Peça a um administrador para atribuir a inspeção.',
          });
          return;
        }
        const { error: message } = toErrorResult(error, 'Não foi possível carregar os técnicos. Tente novamente.');
        set({ techniciansStatus: 'error', techniciansError: message });
      }
    },

    loadUsers: async () => {
      // Só mostra loading na primeira carga; recargas (ex.: após conflito) são silenciosas.
      if (get().usersStatus !== 'ready') set({ usersStatus: 'loading', usersError: null });
      try {
        const users = await usersApi.listUsers();
        set({ users, usersStatus: 'ready', usersError: null });
      } catch (error) {
        const { error: message } = toErrorResult(error, 'Não foi possível carregar os usuários. Tente novamente.');
        set({ usersStatus: 'error', usersError: message });
      }
    },

    // Cadastro central de usuários — evita a duplicidade de registros que hoje frustra a Ana (03 - Problema).
    createUser: async (nome, email, role, senha) => {
      const result = await createUserInternal(nome, email, role, senha);
      if (result.ok) pushAudit('CRIOU', 'Usuário', result.id, `${nome.trim()} · ${role}`);
      return result;
    },
    updateUser: async (id, patch) => {
      if (patch.nome !== undefined && !patch.nome.trim()) return { ok: false, error: 'Informe o nome do usuário.' };
      if (patch.email !== undefined) {
        const normalized = patch.email.trim().toLowerCase();
        if (!isValidEmail(normalized)) return { ok: false, error: 'Informe um e-mail válido.' };
        const duplicate = get().users.some((u) => u.id !== id && u.email.toLowerCase() === normalized);
        if (duplicate) return { ok: false, error: 'Já existe um usuário com esse e-mail.' };
        patch = { ...patch, email: normalized };
      }
      const version = get().users.find((u) => u.id === id)?.version;
      if (version === undefined) return { ok: false, error: 'Recarregue a lista de usuários e tente de novo.' };
      let user: User;
      try {
        user = await usersApi.updateUser(id, patch, version);
      } catch (error) {
        await reloadOnVersionConflict(error);
        return toErrorResult(error, 'Não foi possível salvar as alterações. Tente novamente.');
      }
      set((s) => ({ users: s.users.map((u) => (u.id === id ? user : u)) }));
      pushAudit('ATUALIZOU', 'Usuário', id);
      return { ok: true };
    },
    // RN-002: inativação não exclui histórico — por isso não existe "excluir usuário".
    setUserStatus: async (id, status) => {
      const version = get().users.find((u) => u.id === id)?.version;
      if (version === undefined) return { ok: false, error: 'Recarregue a lista de usuários e tente de novo.' };
      let user: User;
      try {
        user = await usersApi.setUserStatus(id, status, version);
      } catch (error) {
        await reloadOnVersionConflict(error);
        return toErrorResult(error, 'Não foi possível alterar o status. Tente novamente.');
      }
      set((s) => ({ users: s.users.map((u) => (u.id === id ? user : u)) }));
      pushAudit('ALTEROU_STATUS', 'Usuário', id, status);
      return { ok: true };
    },

    // RN-003: acesso ao painel web não é autoatendido — o pedido fica pendente
    // até um ADMIN aprovar (approveAccessRequest), que só então cria a conta.
    requestAccess: (nome, email, role, justificativa) => {
      if (!nome.trim()) return { ok: false, error: 'Informe seu nome completo.' };
      const normalized = email.trim().toLowerCase();
      if (!isValidEmail(normalized)) return { ok: false, error: 'Informe um e-mail válido.' };
      const jaEUsuario = get().users.some((u) => u.email.toLowerCase() === normalized);
      if (jaEUsuario) return { ok: false, error: 'Já existe uma conta com esse e-mail. Tente entrar ou recuperar a senha.' };
      const jaPendente = get().accessRequests.some((r) => r.email.toLowerCase() === normalized && r.status === 'PENDENTE');
      if (jaPendente) return { ok: false, error: 'Já existe uma solicitação pendente para esse e-mail.' };
      const id = newId('req');
      const request: AccessRequest = {
        id,
        nome: nome.trim(),
        email: normalized,
        role,
        justificativa: justificativa?.trim() || undefined,
        status: 'PENDENTE',
        createdAt: new Date().toISOString(),
      };
      set((s) => ({ accessRequests: [request, ...s.accessRequests] }));
      pushAudit('SOLICITOU_ACESSO', 'Pedido de acesso', id, `${nome.trim()} · ${role}`);
      return { ok: true, id };
    },

    approveAccessRequest: async (requestId, senha) => {
      const request = get().accessRequests.find((r) => r.id === requestId);
      if (!request) return { ok: false, error: 'Solicitação não encontrada.' };
      if (request.status !== 'PENDENTE') return { ok: false, error: 'Esta solicitação já foi decidida.' };
      const result = await createUserInternal(request.nome, request.email, request.role, senha);
      if (!result.ok) return result;
      set((s) => ({
        accessRequests: s.accessRequests.map((r) => (r.id === requestId ? { ...r, status: 'APROVADA' } : r)),
      }));
      pushAudit('APROVOU_ACESSO', 'Pedido de acesso', requestId, `${request.nome} · ${request.role}`);
      return { ok: true };
    },

    rejectAccessRequest: (requestId) => {
      set((s) => ({
        accessRequests: s.accessRequests.map((r) => (r.id === requestId ? { ...r, status: 'REJEITADA' } : r)),
      }));
      pushAudit('REJEITOU_ACESSO', 'Pedido de acesso', requestId);
    },

    // RN-015: título e categoria obrigatórios. O título é único na API (409 se repetir).
    loadInspection: async (id) => {
      try {
        const inspection = await inspectionsApi.getInspection(id);
        set((s) => ({ inspections: [inspection, ...s.inspections.filter((item) => item.id !== id)] }));
      } catch {
        // A tela de detalhe mostra o estado de erro apropriado; não mantém um registro fictício.
      }
    },

    loadModels: async () => {
      set({ modelsStatus: 'loading', modelsError: null });
      try {
        const summaries = await modelsApi.listModels();
        // A rota de catálogo devolve apenas os metadados do template. A página
        // também exibe os totais de seções/itens, então precisa carregar a
        // estrutura da versão correspondente antes de gravar os modelos no
        // store. Sem esta hidratação, todos os cartões aparecem com 0 itens,
        // mesmo quando o checklist existe na API.
        const models = await Promise.all(
          summaries.map(async (model) => {
            const versionId = model.draftVersionId ?? model.latestVersionId;
            if (!versionId) return model;
            try {
              const sections = await sectionsApi.listSections(versionId);
              const withItems = await Promise.all(
                sections.map(async (section) => ({
                  ...section,
                  items: await itemsApi.listItems(section.id),
                }))
              );
              return { ...model, sections: withItems };
            } catch {
              // A listagem continua utilizável para agendamento mesmo que um
              // total de checklist isolado não possa ser obtido.
              return model;
            }
          })
        );
        set({ models, modelsStatus: 'ready', modelsError: null });
      } catch (error) {
        const { error: message } = toErrorResult(error, 'Não foi possível carregar os modelos. Tente novamente.');
        set({ modelsStatus: 'error', modelsError: message });
      }
    },

    createDraftModel: async (input) => {
      const title = input.title.trim();
      const category = input.category.trim();
      const description = input.description?.trim() ?? '';
      const invalid = validateModelMeta({ title, category, description }, { requireTitle: true, requireCategory: true });
      if (invalid) return { ok: false, error: invalid };
      let draft: InspectionModel;
      try {
        draft = await modelsApi.createModel({ title, category, description: description || undefined });
      } catch (error) {
        return toErrorResult(error, 'Não foi possível criar o modelo. Tente novamente.');
      }
      set((s) => ({ models: [draft, ...s.models] }));
      pushAudit('CRIOU', 'Modelo de inspeção', draft.id, draft.title);
      return { ok: true, id: draft.id };
    },

    loadModel: async (modelId) => {
      set({ modelLoad: { id: modelId, status: 'loading', error: null } });
      let loaded: InspectionModel;
      try {
        loaded = await modelsApi.getModel(modelId);
        const versionId = loaded.draftVersionId ?? loaded.latestVersionId;
        if (versionId) {
          const sections = await sectionsApi.listSections(versionId);
          const withItems = await Promise.all(
            sections.map(async (section) => ({
              ...section,
              items: await itemsApi.listItems(section.id),
            }))
          );
          loaded = { ...loaded, sections: withItems };
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
          set({ modelLoad: { id: modelId, status: 'not-found', error: error.message } });
          return;
        }
        const { error: message } = toErrorResult(error, 'Não foi possível carregar o modelo. Tente novamente.');
        set({ modelLoad: { id: modelId, status: 'error', error: message } });
        return;
      }
      set((s) => {
        const existing = s.models.find((m) => m.id === modelId);
        return {
          models: existing ? s.models.map((m) => (m.id === modelId ? loaded : m)) : [loaded, ...s.models],
          modelLoad: { id: modelId, status: 'ready', error: null },
        };
      });
    },

    saveModelMeta: async (modelId, patch) => {
      const model = get().models.find((m) => m.id === modelId);
      if (!model) return { ok: false, error: 'Modelo não encontrado.' };
      if (isLocked(model)) {
        return { ok: false, error: 'A versão publicada é imutável. Crie uma nova versão para alterá-la (RN-019).' };
      }
      const clean = {
        title: patch.title?.trim(),
        category: patch.category?.trim(),
        description: patch.description?.trim(),
      };
      const invalid = validateModelMeta(clean, {
        requireTitle: patch.title !== undefined,
        requireCategory: patch.category !== undefined,
      });
      if (invalid) return { ok: false, error: invalid };
      // Modelo local (dados de exemplo) ou nova versão de um modelo publicado: a API só aceita
      // editar rascunhos (409 TEMPLATE_NOT_EDITABLE), então a edição fica só na tela.
      if (model.lockVersion === undefined || model.status !== 'RASCUNHO') {
        get().updateModelMeta(modelId, clean);
        return { ok: true };
      }
      let updated: InspectionModel;
      try {
        updated = await modelsApi.updateModelMeta(modelId, clean, model.lockVersion);
      } catch (error) {
        // Conflito de versão ou modelo que deixou de ser rascunho: recarrega o estado atual.
        if (error instanceof ApiError && (error.code === 'VERSION_CONFLICT' || error.code === 'TEMPLATE_NOT_EDITABLE')) {
          await get().loadModel(modelId);
        }
        return toErrorResult(error, 'Não foi possível salvar as alterações. Tente novamente.');
      }
      // A API ainda não devolve seções: mantém as da tela.
      set((s) => ({ models: s.models.map((m) => (m.id === modelId ? { ...updated, sections: m.sections } : m)) }));
      pushAudit('ATUALIZOU', 'Modelo de inspeção', modelId, updated.title);
      return { ok: true };
    },

    saveModel: async (modelId) => {
      const model = get().models.find((m) => m.id === modelId);
      if (!model) return { ok: false, error: 'Modelo não encontrado.' };
      if (isLocked(model)) return { ok: false, error: 'A versão publicada é imutável (RN-019).' };
      try {
        if (model.lockVersion === undefined) {
          return { ok: false, error: 'Este modelo não está disponível na API. Atualize a página e tente novamente.' };
        }
        const saved = await modelsApi.updateModelMeta(modelId, {
          title: model.title,
          category: model.category,
          description: model.description,
        }, model.lockVersion);

        // A edição da estrutura é incremental na API. Porém, uma seção/item pode
        // ter sido criado enquanto a versão draft ainda não estava hidratada (por
        // exemplo, logo após criar o modelo). Nesse caso ele tem um id local e
        // antes era perdido no refresh: este "salvar" reconcilia a estrutura com
        // a versão draft retornada pelo servidor.
        if (!saved.draftVersionId) {
          return { ok: false, error: 'A API não retornou uma versão de rascunho para salvar a estrutura do modelo.' };
        }

        const sections = [] as ModelSection[];
        for (const localSection of normalizeSectionOrder(model.sections)) {
          const section = isApiUuid(localSection.id)
            ? localSection
            : await sectionsApi.createSection(saved.draftVersionId, {
                title: localSection.title.trim() || 'Nova seção',
                description: localSection.description,
                displayOrder: localSection.displayOrder,
              });

          const items = [] as ModelItem[];
          for (const localItem of localSection.items) {
            if (isApiUuid(localItem.id) && section.id === localSection.id) {
              items.push(localItem);
              continue;
            }
            items.push(await itemsApi.createItem(section.id, localItem, items.length));
          }
          sections.push({ ...section, items });
        }

        set((s) => ({
          models: s.models.map((current) => current.id === modelId ? { ...saved, sections } : current),
        }));
      } catch (error) {
        return toErrorResult(error, 'Não foi possível salvar o modelo. Tente novamente.');
      }
      pushAudit('ATUALIZOU', 'Modelo de inspeção', modelId);
      return { ok: true };
    },

    updateModelMeta: (modelId, patch) => {
      set((s) => ({
        models: s.models.map((m) => (m.id === modelId && !isLocked(m) ? { ...m, ...patch, updatedAt: new Date().toISOString() } : m)),
      }));
    },

    addSection: async (modelId) => {
      const model = get().models.find((m) => m.id === modelId);
      if (!model) return { ok: false, error: 'Modelo não encontrado.' };
      if (isLocked(model)) return { ok: false, error: 'A versão publicada é imutável (RN-019).' };

      const displayOrder = nextDisplayOrder(model.sections);
      let section: ModelSection;
      if (model.draftVersionId) {
        try {
          section = await sectionsApi.createSection(model.draftVersionId, {
            title: 'Nova seção',
            displayOrder,
          });
        } catch (error) {
          return toErrorResult(error, 'Não foi possível criar a seção. Tente novamente.');
        }
      } else {
        section = { id: newId('sec'), title: 'Nova seção', displayOrder, items: [] };
      }

      set((s) => ({
        models: s.models.map((m) => (m.id === modelId ? { ...m, sections: [...m.sections, section] } : m)),
      }));
      return { ok: true };
    },

    removeSection: (modelId, sectionId) => {
      set((s) => ({
        models: s.models.map((m) =>
          m.id === modelId && !isLocked(m)
            ? { ...m, sections: normalizeSectionOrder(m.sections.filter((sec) => sec.id !== sectionId)) }
            : m
        ),
      }));
    },

    moveSection: async (modelId, sectionId, direction) => {
      const model = get().models.find((m) => m.id === modelId);
      if (!model) return { ok: false, error: 'Modelo não encontrado.' };
      if (isLocked(model)) return { ok: false, error: 'A versão publicada é imutável (RN-019).' };

      const sections = moveSectionInList(model.sections, sectionId, direction);
      if (sections === model.sections) return { ok: true };

      if (model.draftVersionId && sections.every((sec) => isApiUuid(sec.id))) {
        try {
          const ordered = await sectionsApi.reorderSections(model.draftVersionId, sections);
          // Preserva itens já carregados (reorder devolve seções vazias).
          const withItems = ordered.map((sec) => ({
            ...sec,
            items: sections.find((s) => s.id === sec.id)?.items ?? [],
          }));
          set((s) => ({
            models: s.models.map((m) =>
              m.id === modelId ? { ...m, sections: withItems, updatedAt: new Date().toISOString() } : m
            ),
          }));
        } catch (error) {
          return toErrorResult(error, 'Não foi possível reordenar as seções. Tente novamente.');
        }
      } else {
        set((s) => ({
          models: s.models.map((m) =>
            m.id === modelId ? { ...m, sections, updatedAt: new Date().toISOString() } : m
          ),
        }));
      }
      return { ok: true };
    },

    updateSectionTitle: (modelId, sectionId, title) => {
      set((s) => ({
        models: s.models.map((m) =>
          m.id === modelId && !isLocked(m)
            ? { ...m, sections: m.sections.map((sec) => (sec.id === sectionId ? { ...sec, title } : sec)) }
            : m
        ),
      }));
    },

    addItem: async (modelId, sectionId) => {
      const model = get().models.find((m) => m.id === modelId);
      if (!model) return { ok: false, error: 'Modelo não encontrado.' };
      if (isLocked(model)) return { ok: false, error: 'A versão publicada é imutável (RN-019).' };
      const section = model.sections.find((sec) => sec.id === sectionId);
      if (!section) return { ok: false, error: 'Seção não encontrada.' };

      const draft: ModelItem = {
        id: newId('item'),
        title: 'Novo item',
        type: 'CONFORMITY',
        required: false,
        evidenceRequiredOnFailure: false,
        observationRequiredOnFailure: false,
      };

      let item = draft;
      if (isApiUuid(sectionId)) {
        try {
          item = await itemsApi.createItem(sectionId, draft, section.items.length);
        } catch (error) {
          return toErrorResult(error, 'Não foi possível criar o item. Tente novamente.');
        }
      }

      set((s) => ({
        models: s.models.map((m) =>
          m.id === modelId
            ? {
                ...m,
                sections: m.sections.map((sec) =>
                  sec.id === sectionId ? { ...sec, items: [...sec.items, item] } : sec
                ),
              }
            : m
        ),
      }));
      return { ok: true };
    },

    removeItem: (modelId, sectionId, itemId) => {
      set((s) => ({
        models: s.models.map((m) =>
          m.id === modelId && !isLocked(m)
            ? {
                ...m,
                sections: m.sections.map((sec) =>
                  sec.id === sectionId ? { ...sec, items: sec.items.filter((it) => it.id !== itemId) } : sec
                ),
              }
            : m
        ),
      }));
    },

    updateItem: async (modelId, sectionId, itemId, patch) => {
      const model = get().models.find((m) => m.id === modelId);
      if (!model) return { ok: false, error: 'Modelo não encontrado.' };
      if (isLocked(model)) return { ok: false, error: 'A versão publicada é imutável (RN-019).' };

      const current = model.sections.flatMap((sec) => sec.items).find((it) => it.id === itemId);
      if (!current) return { ok: false, error: 'Item não encontrado.' };
      const nextLocal = applyItemPatch(current, patch);

      // Otimista na tela; persiste na API quando o item já tem UUID.
      set((s) => ({
        models: s.models.map((m) =>
          m.id === modelId && !isLocked(m)
            ? {
                ...m,
                sections: m.sections.map((sec) =>
                  sec.id === sectionId
                    ? { ...sec, items: sec.items.map((it) => (it.id === itemId ? nextLocal : it)) }
                    : sec
                ),
              }
            : m
        ),
      }));

      if (isApiUuid(sectionId) && isApiUuid(itemId)) {
        try {
          const saved = await itemsApi.updateItem(sectionId, itemId, {
            title: patch.title !== undefined ? nextLocal.title : undefined,
            type: patch.type !== undefined ? nextLocal.type : undefined,
            required: patch.required !== undefined ? nextLocal.required : undefined,
            observationRequiredOnFailure:
              patch.observationRequiredOnFailure !== undefined || patch.type !== undefined
                ? nextLocal.observationRequiredOnFailure
                : undefined,
            evidenceRequiredOnFailure:
              patch.evidenceRequiredOnFailure !== undefined || patch.type !== undefined
                ? nextLocal.evidenceRequiredOnFailure
                : undefined,
            options: patch.options !== undefined || patch.type === 'SINGLE_CHOICE' ? nextLocal.options : undefined,
          });
          set((s) => ({
            models: s.models.map((m) =>
              m.id === modelId
                ? {
                    ...m,
                    sections: m.sections.map((sec) =>
                      sec.id === sectionId
                        ? { ...sec, items: sec.items.map((it) => (it.id === itemId ? saved : it)) }
                        : sec
                    ),
                  }
                : m
            ),
          }));
        } catch (error) {
          // Reverte o otimista.
          set((s) => ({
            models: s.models.map((m) =>
              m.id === modelId
                ? {
                    ...m,
                    sections: m.sections.map((sec) =>
                      sec.id === sectionId
                        ? { ...sec, items: sec.items.map((it) => (it.id === itemId ? current : it)) }
                        : sec
                    ),
                  }
                : m
            ),
          }));
          return toErrorResult(error, 'Não foi possível salvar o item. Tente novamente.');
        }
      }
      return { ok: true };
    },

    // RN-015/016: precisa de título, categoria e ao menos uma seção com item válido.
    // RN-020: publicar um modelo já publicado gera uma nova versão, preservando a anterior.
    publishModel: async (modelId) => {
      const model = get().models.find((m) => m.id === modelId);
      if (!model) return { ok: false, error: 'Modelo não encontrado.' };
      // RN-019: a versão publicada não é publicada de novo; é preciso criar uma nova versão.
      if (isLocked(model)) {
        return { ok: false, error: 'Esta versão já está publicada e é imutável. Crie uma nova versão para alterá-la (RN-019).' };
      }
      // Mesma validação da prévia e do botão Publicar (RN-015/016 + o que a API exige).
      const [blocking] = blockingIssues(validateModel(model));
      if (blocking) return { ok: false, error: blocking.message };
      // RN-020: só gera nova versão se algo mudou desde a publicada.
      if (!hasUnpublishedChanges(model)) {
        return { ok: false, error: `Nenhuma alteração desde a versão v${model.version}. Altere o modelo antes de publicar.` };
      }

      // Seções e itens já foram persistidos. Publicar só promove o rascunho
      // (POST /inspection-templates/{id}/publish). Quem numera a versão é a API.
      let published: InspectionModel;
      try {
        published = await modelsApi.publishModel(modelId, model.lockVersion ?? 0);
      } catch (error) {
        return toErrorResult(error, 'Não foi possível publicar o modelo. Tente novamente.');
      }
      // A API pode não devolver as seções: mantém as que foram validadas e enviadas.
      replaceModel(
        markPublished({
          ...published,
          sections: published.sections?.length ? published.sections : model.sections,
        })
      );
      pushAudit('PUBLICOU', 'Modelo de inspeção', modelId, `${published.title} · v${published.version}`);
      return { ok: true };
    },

    startNewModelVersion: (modelId) => {
      set((s) => ({
        models: s.models.map((m) => (m.id === modelId ? startNewVersion(m) : m)),
      }));
      pushAudit('INICIOU_NOVA_VERSAO', 'Modelo de inspeção', modelId);
    },

    discardNewModelVersion: (modelId) => {
      set((s) => ({
        models: s.models.map((m) => (m.id === modelId ? discardNewVersion(m) : m)),
      }));
      pushAudit('DESCARTOU_NOVA_VERSAO', 'Modelo de inspeção', modelId);
    },

    // RN-024/025/027: inspeção precisa de versão publicada, dados básicos e técnico ativo.
    scheduleInspection: async (input) => {
      const model = get().models.find((m) => m.id === input.modeloId);
      if (!model || model.status !== 'PUBLICADO') {
        return { ok: false, error: 'Selecione um modelo com versão publicada (RN-024).' };
      }
      const tech = get().users.find((u) => u.id === input.tecnicoId);
      const blockedTechnician = assignBlockedReason(tech);
      if (!tech || blockedTechnician) return { ok: false, error: blockedTechnician ?? UNKNOWN_FALLBACK };
      // RN-025 + o que a API exige: data futura e orientações até 2000 caracteres.
      const invalid = validateSchedule(input);
      if (invalid) return { ok: false, error: invalid };
      // Cliente inativo fica fora de novos agendamentos (a API também valida).
      const client = get().clients.find((c) => c.id === input.clienteId);
      if (client && !client.ativo) {
        return { ok: false, error: 'Cliente inativo não pode receber novos agendamentos.' };
      }
      const location = get().locations.find((l) => l.id === input.localId);
      if (location && !location.ativo) {
        return { ok: false, error: 'Local inativo não pode receber novos agendamentos.' };
      }

      let inspection: Inspection;
      if (!model.templateVersionId) {
        return { ok: false, error: 'A versão publicada deste modelo não está disponível. Atualize a página e tente novamente.' };
        /*
        // O modelo ainda não tem o id da versão publicada na API (que o agendamento exige):
        // a inspeção nasce ATRIBUÍDA só na tela, sem chamar a API.
        inspection = buildLocalInspection(input, model, newId('INS'));
        */
      }
      {
        try {
          inspection = await inspectionsApi.scheduleInspection(input, model.templateVersionId!, model.version);
        } catch (error) {
          return toErrorResult(error, 'Não foi possível agendar a inspeção. Tente novamente.');
        }
      }
      set((s) => ({ inspections: [inspection, ...s.inspections] }));
      pushAudit('AGENDOU', 'Inspeção', inspection.id, `${tech.nome} · ${new Date(input.dataPrevista).toLocaleDateString('pt-BR')}`);
      return { ok: true, id: inspection.id };
    },

    reassignInspection: async (inspectionId, tecnicoId) => {
      const inspection = get().inspections.find((i) => i.id === inspectionId);
      if (!inspection) return { ok: false, error: 'Inspeção não encontrada.' };
      const blockedInspection = reassignBlockedReason(inspection, tecnicoId);
      if (blockedInspection) return { ok: false, error: blockedInspection };
      const tech = get().users.find((u) => u.id === tecnicoId);
      const blockedTechnician = assignBlockedReason(tech);
      if (!tech || blockedTechnician) return { ok: false, error: blockedTechnician ?? UNKNOWN_FALLBACK };

      let update: Pick<Inspection, 'tecnicoId' | 'status' | 'version'> = { tecnicoId, status: 'ATRIBUIDA', version: inspection.version };
      // Inspeção que veio da API (tem version): o servidor também valida o técnico e o estado.
      if (inspection.version !== undefined) {
        try {
          update = await inspectionsApi.assignInspection(inspectionId, tecnicoId, inspection.version);
        } catch (error) {
          return toErrorResult(error, 'Não foi possível alterar o técnico. Tente novamente.');
        }
      }
      set((s) => ({ inspections: s.inspections.map((i) => (i.id === inspectionId ? { ...i, ...update } : i)) }));
      pushAudit('REATRIBUIU', 'Inspeção', inspectionId, `${tech.nome}`);
      return { ok: true };
    },

    cancelInspection: async (inspectionId, justificativa) => {
      const inspection = get().inspections.find((i) => i.id === inspectionId);
      if (!inspection) return { ok: false, error: 'Inspeção não encontrada.' };
      const blocked = cancelBlockedReason(inspection.status);
      if (blocked) return { ok: false, error: blocked };
      const invalid = validateJustification(justificativa);
      if (invalid) return { ok: false, error: invalid };
      const user = get().currentUser;
      if (!user) return { ok: false, error: 'Sua sessão expirou. Entre novamente para cancelar a inspeção.' };

      if (inspection.version !== undefined) {
        try {
          const updated = await inspectionsApi.cancelInspection(inspectionId, justificativa, inspection.version);
          const fromApi = updated.cancelamento ?? buildCancellation({ id: user.id, nome: user.nome }, justificativa);
          const cancelamento = {
            ...fromApi,
            porNome: fromApi.porId === user.id || !fromApi.porId ? user.nome : fromApi.porNome,
          };
          set((s) => ({
            inspections: s.inspections.map((i) =>
              i.id === inspectionId
                ? { ...i, status: 'CANCELADA' as const, version: updated.version, cancelamento }
                : i
            ),
            syncQueue: s.syncQueue.filter((q) => q.inspectionId !== inspectionId),
          }));
          pushAudit('CANCELOU', 'Inspeção', inspectionId, cancelamento.justificativa);
          return { ok: true };
        } catch (error) {
          return toErrorResult(error, 'Não foi possível cancelar a inspeção. Tente novamente.');
        }
      }

      const cancelamento = buildCancellation({ id: user.id, nome: user.nome }, justificativa);
      set((s) => ({
        inspections: s.inspections.map((i) => (i.id === inspectionId ? { ...i, status: 'CANCELADA', cancelamento } : i)),
        // Nada mais a sincronizar de uma inspeção cancelada.
        syncQueue: s.syncQueue.filter((q) => q.inspectionId !== inspectionId),
      }));
      pushAudit('CANCELOU', 'Inspeção', inspectionId, cancelamento.justificativa);
      return { ok: true };
    },

    // Revisão (UC-16 / PBI-0059): POST .../review/start → UNDER_REVIEW (EM_REVISAO).
    // Merge só status/version para preservar respostas locais; checklist admin vem da API (0057).
    startReview: async (inspectionId) => {
      try {
        const update = await inspectionsApi.startReview(inspectionId);
        set((s) => ({
          inspections: s.inspections.map((i) =>
            i.id === inspectionId ? { ...i, status: update.status, version: update.version } : i
          ),
        }));
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.status === 403) return { ok: false, error: 'Seu perfil não pode iniciar a revisão.', code: error.code };
          if (error.status === 404) return { ok: false, error: 'Inspeção não encontrada.', code: error.code };
          if (error.status === 401) return { ok: false, error: 'Sessão expirada. Entre novamente.', code: error.code };
          if (error.code === 'INSPECTION_NOT_REVIEWABLE' || error.status === 409) {
            return { ok: false, error: 'Esta inspeção não está aguardando revisão.', code: error.code };
          }
        }
        if (error instanceof NetworkError) {
          return { ok: false, error: 'Não foi possível iniciar a revisão. Tente novamente.' };
        }
        return toErrorResult(error, 'Não foi possível iniciar a revisão. Tente novamente.');
      }
      pushAudit('INICIOU_REVISAO', 'Inspeção', inspectionId);
      return { ok: true };
    },

    // PBI-0060: POST .../review/approve → APPROVED (APROVADA). Merge status/version + review local.
    approveInspection: async (inspectionId, comentario) => {
      try {
        const update = await inspectionsApi.approveInspection(inspectionId, comentario);
        const supervisorNome = get().currentUser?.nome ?? 'Supervisor';
        const trimmed = comentario?.trim();
        set((s) => ({
          inspections: s.inspections.map((i) =>
            i.id === inspectionId
              ? {
                  ...i,
                  status: update.status,
                  version: update.version,
                  review: {
                    supervisorNome,
                    comentario: trimmed || undefined,
                    decidedAt: new Date().toISOString(),
                  },
                }
              : i
          ),
        }));
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.status === 403) return { ok: false, error: 'Seu perfil não pode aprovar esta inspeção.', code: error.code };
          if (error.status === 404) return { ok: false, error: 'Inspeção não encontrada.', code: error.code };
          if (error.status === 401) return { ok: false, error: 'Sessão expirada. Entre novamente.', code: error.code };
          if (error.code === 'INSPECTION_NOT_REVIEWABLE' || error.status === 409) {
            return { ok: false, error: 'Esta inspeção não está em revisão.', code: error.code };
          }
        }
        if (error instanceof NetworkError) {
          return { ok: false, error: 'Não foi possível aprovar a inspeção. Tente novamente.' };
        }
        return toErrorResult(error, 'Não foi possível aprovar a inspeção. Tente novamente.');
      }
      pushAudit('APROVOU', 'Inspeção', inspectionId, comentario);
      return { ok: true };
    },

    ensureInspectionFromReviewQueue: (item) => {
      set((s) => {
        if (s.inspections.some((i) => i.id === item.id)) return s;
        const stub: Inspection = {
          id: item.id,
          clienteId: item.clientId,
          localId: item.siteId,
          tecnicoId: item.technicianId,
          modeloId: '',
          modeloVersao: 0,
          prioridade: item.prioridade,
          dataPrevista: item.scheduledFor,
          status: 'ENVIADA',
          answers: {},
          nonConformities: {},
        };
        return { inspections: [...s.inspections, stub] };
      });
    },

    // PBI-0061 / RN-080: POST .../review/reject → REJECTED (REPROVADA); motivo obrigatório.
    rejectInspection: async (inspectionId, motivo) => {
      const trimmed = motivo.trim();
      if (!trimmed) return { ok: false, error: 'Informe o motivo da reprovação.' };
      if (trimmed.length > inspectionsApi.REJECT_MOTIVO_MAX) {
        return { ok: false, error: 'O motivo deve ter no máximo 2000 caracteres.' };
      }
      try {
        const update = await inspectionsApi.rejectInspection(inspectionId, trimmed);
        const supervisorNome = get().currentUser?.nome ?? 'Supervisor';
        set((s) => ({
          inspections: s.inspections.map((i) =>
            i.id === inspectionId
              ? {
                  ...i,
                  status: update.status,
                  version: update.version,
                  review: {
                    supervisorNome,
                    motivoReprovacao: trimmed,
                    decidedAt: new Date().toISOString(),
                  },
                }
              : i
          ),
        }));
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.status === 403) return { ok: false, error: 'Seu perfil não pode reprovar esta inspeção.', code: error.code };
          if (error.status === 404) return { ok: false, error: 'Inspeção não encontrada.', code: error.code };
          if (error.status === 401) return { ok: false, error: 'Sessão expirada. Entre novamente.', code: error.code };
          if (error.status === 400) return { ok: false, error: 'Informe um motivo válido para reprovar.', code: error.code };
          if (error.code === 'INSPECTION_NOT_REVIEWABLE' || error.status === 409) {
            return { ok: false, error: 'Esta inspeção não está em revisão.', code: error.code };
          }
        }
        if (error instanceof NetworkError) {
          return { ok: false, error: 'Não foi possível reprovar a inspeção. Tente novamente.' };
        }
        return toErrorResult(error, 'Não foi possível reprovar a inspeção. Tente novamente.');
      }
      pushAudit('REPROVOU', 'Inspeção', inspectionId, trimmed);
      return { ok: true };
    },

    resolveNonConformity: async (inspectionId, itemId, status) => {
      try {
        replaceInspection(await inspectionsApi.setNonConformityStatus(inspectionId, itemId, status));
      } catch (error) {
        return toErrorResult(error, 'Não foi possível atualizar a não conformidade. Tente novamente.');
      }
      pushAudit(status === 'RESOLVIDA' ? 'RESOLVEU' : 'REABRIU', 'Não conformidade', `${inspectionId}/${itemId}`);
      return { ok: true };
    },

    // Devolve para correção: mesmo endpoint reject da API; UI permanece DEVOLVIDA.
    returnForCorrection: async (inspectionId, comentario) => {
      const trimmed = comentario.trim();
      if (!trimmed) {
        return { ok: false, error: 'Descreva o que precisa ser corrigido antes de devolver ao técnico.' };
      }
      if (trimmed.length > inspectionsApi.REJECT_MOTIVO_MAX) {
        return { ok: false, error: 'O comentário deve ter no máximo 2000 caracteres.' };
      }
      try {
        const update = await inspectionsApi.returnForCorrection(inspectionId, trimmed);
        const supervisorNome = get().currentUser?.nome ?? 'Supervisor';
        const decidedAt = new Date().toISOString();
        set((s) => ({
          inspections: s.inspections.map((i) =>
            i.id === inspectionId
              ? {
                  ...i,
                  status: 'DEVOLVIDA',
                  version: update.version,
                  correcoes: [
                    ...(i.correcoes ?? []),
                    { supervisorNome, comentario: trimmed, createdAt: decidedAt },
                  ],
                }
              : i
          ),
        }));
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.status === 403) {
            return { ok: false, error: 'Seu perfil não pode devolver esta inspeção.', code: error.code };
          }
          if (error.status === 404) return { ok: false, error: 'Inspeção não encontrada.', code: error.code };
          if (error.status === 401) return { ok: false, error: 'Sessão expirada. Entre novamente.', code: error.code };
          if (error.status === 400) {
            return { ok: false, error: 'Informe um comentário válido para devolver.', code: error.code };
          }
          if (error.code === 'INSPECTION_NOT_REVIEWABLE' || error.status === 409) {
            return { ok: false, error: 'Esta inspeção não está em revisão.', code: error.code };
          }
        }
        if (error instanceof NetworkError) {
          return { ok: false, error: 'Não foi possível devolver a inspeção. Tente novamente.' };
        }
        return toErrorResult(error, 'Não foi possível devolver a inspeção. Tente novamente.');
      }
      pushAudit('DEVOLVEU', 'Inspeção', inspectionId, trimmed);
      return { ok: true };
    },

    // RN-039: itens críticos não conformes exigem evidência anexada.
    saveAnswer: (inspectionId, itemId, patch) => {
      set((s) => ({
        inspections: s.inspections.map((i) => {
          if (i.id !== inspectionId) return i;
          const prev: Answer = i.answers[itemId] ?? { itemId, evidenceCount: 0 };
          const answer: Answer = { ...prev, ...patch };
          const status = i.status === 'ATRIBUIDA' || i.status === 'DEVOLVIDA' ? 'EM_ANDAMENTO' : i.status;
          return { ...i, status, answers: { ...i.answers, [itemId]: answer } };
        }),
        syncQueue: [...s.syncQueue, { id: newId('sync'), inspectionId, descricao: 'Resposta do checklist', createdAt: new Date().toISOString() }],
      }));
    },

    saveNonConformity: (inspectionId, itemId, patch) => {
      set((s) => ({
        inspections: s.inspections.map((i) => {
          if (i.id !== inspectionId) return i;
          const prev = i.nonConformities[itemId];
          const nc = {
            id: prev?.id ?? newId('nc'),
            itemId,
            titulo: prev?.titulo ?? '',
            descricao: prev?.descricao ?? '',
            criticidade: prev?.criticidade ?? ('MEDIA' as Criticidade),
            evidenceCount: prev?.evidenceCount ?? 0,
            status: prev?.status ?? ('ABERTA' as NonConformityStatus),
            ...patch,
          };
          return { ...i, nonConformities: { ...i.nonConformities, [itemId]: nc } };
        }),
        syncQueue: [...s.syncQueue, { id: newId('sync'), inspectionId, descricao: 'Não conformidade registrada', createdAt: new Date().toISOString() }],
      }));
    },

    // RN-039/040: todo item obrigatório precisa de resposta; não conformidade crítica exige evidência
    // e, quando o item pede, observação (PBI-0021.1).
    submitInspection: async (inspectionId) => {
      const inspection = get().inspections.find((i) => i.id === inspectionId);
      if (!inspection) return { ok: false, error: 'Inspeção não encontrada.' };
      const model = get().models.find((m) => m.id === inspection.modeloId);
      if (!model) return { ok: false, error: 'Modelo da inspeção não encontrado.' };

      for (const section of model.sections) {
        for (const item of section.items) {
          const answer = inspection.answers[item.id];
          if (item.required && !isAnswerFilled(answer)) {
            return { ok: false, error: `Responda o item obrigatório "${item.title}" antes de enviar.` };
          }
          // Regras "na falha" (PBI-0021.1): observação e evidência obrigatórias quando não conforme.
          if (missingObservation(item, answer)) {
            return { ok: false, error: `O item "${item.title}" exige uma observação quando não conforme. Preencha antes de enviar.` };
          }
          if (answer?.conformity === 'NAO_CONFORME' && missingEvidence(item, inspection.nonConformities[item.id]?.evidenceCount)) {
            return { ok: false, error: `O item "${item.title}" é crítico e exige evidência para a não conformidade registrada (RN-039).` };
          }
        }
      }

      // Envia o que está preenchido e só então fecha a inspeção na API.
      try {
        await inspectionsApi.syncResponses(inspection);
        replaceInspection(await inspectionsApi.submitInspection(inspectionId));
      } catch (error) {
        return toErrorResult(error, 'Não foi possível enviar a inspeção. Suas respostas continuam salvas neste dispositivo.');
      }
      set((s) => ({ syncQueue: s.syncQueue.filter((q) => q.inspectionId !== inspectionId) }));
      pushAudit('ENVIOU', 'Inspeção', inspectionId);
      return { ok: true };
    },

    saveGeolocation: (inspectionId, geo) => {
      const geolocalizacao: Geolocalizacao = { ...geo, capturedAt: new Date().toISOString() };
      set((s) => ({
        inspections: s.inspections.map((i) => (i.id === inspectionId ? { ...i, geolocalizacao } : i)),
        syncQueue: [...s.syncQueue, { id: newId('sync'), inspectionId, descricao: 'Localização capturada', createdAt: new Date().toISOString() }],
      }));
    },

    // RN-041 (implícito): confirmar o equipamento correto via QR Code antes de responder.
    confirmEquipmentQr: (inspectionId, qrCode) => {
      const inspection = get().inspections.find((i) => i.id === inspectionId);
      if (!inspection) return { ok: false, error: 'Inspeção não encontrada.' };
      const equipment = get().equipment.find((e) => e.id === inspection.equipamentoId);
      if (!equipment) return { ok: false, error: 'Esta inspeção não possui um equipamento vinculado.' };
      if (equipment.qrCode !== qrCode) {
        return { ok: false, error: `QR Code não corresponde a "${equipment.nome}". Verifique se está no equipamento correto.` };
      }
      const qrConfirmadoEm = new Date().toISOString();
      set((s) => ({
        inspections: s.inspections.map((i) => (i.id === inspectionId ? { ...i, qrConfirmadoEm } : i)),
        syncQueue: [...s.syncQueue, { id: newId('sync'), inspectionId, descricao: 'Equipamento confirmado via QR Code', createdAt: qrConfirmadoEm }],
      }));
      return { ok: true };
    },

    // Sincronização offline: a fila só guarda "o que mudou" — o payload enviado é
    // o estado atual de cada inspeção pendente. Itens só saem da fila quando a
    // API confirma; se uma inspeção falhar, as demais seguem e o erro é reportado.
    syncNow: async () => {
      if (get().syncing) return { ok: true };
      const pendingIds = Array.from(new Set(get().syncQueue.map((q) => q.inspectionId)));
      if (pendingIds.length === 0) return { ok: true };
      set({ syncing: true });
      let failure: { ok: false; error: string } | null = null;
      const synced: string[] = [];
      for (const id of pendingIds) {
        const inspection = get().inspections.find((i) => i.id === id);
        if (!inspection) {
          synced.push(id);
          continue;
        }
        try {
          // O status é decidido pela API — a resposta do sync não sobrescreve o estado local.
          await inspectionsApi.syncResponses(inspection);
          synced.push(id);
        } catch (error) {
          failure ??= toErrorResult(error, 'Não foi possível sincronizar. Tente novamente.');
        }
      }
      set((s) => ({
        syncing: false,
        syncQueue: s.syncQueue.filter((q) => !synced.includes(q.inspectionId)),
        lastSyncAt: synced.length > 0 ? new Date().toISOString() : s.lastSyncAt,
      }));
      return failure ?? { ok: true };
    },
      };
    },
    {
      name: 'fieldcore-session',
      storage: createJSONStorage(sessionOrNoopStorage),
      partialize: (state) => ({ currentUser: state.currentUser }),
    }
  )
);

// Sessão expirada (401 numa requisição autenticada) — desloga e deixa o
// Shell redirecionar ao login, como um refresh normal de página faria.
// Sem chamar a API: o token já é inválido e o logout remoto entraria em 401 de novo.
onUnauthorized(() => {
  useAppStore.getState().logout({ remote: false });
});

// Access token expirado (401): renova com o refresh token, sem pedir login de
// novo. Refresh inválido/expirado/revogado → false (o http.ts encerra a sessão);
// erro de rede propaga e não derruba a sessão.
onRefresh(async () => {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;
  try {
    const renewed = await apiRefresh(refreshToken);
    setAuthToken(renewed.token);
    setRefreshToken(renewed.refreshToken);
    return true;
  } catch (error) {
    if (error instanceof ApiError) return false;
    throw error;
  }
});
