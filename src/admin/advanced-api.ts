import { ApiError, onlineConfRequest } from '../api';

export type Permission = 'read' | 'create' | 'update' | 'delete' | 'approve';
export type ResourceKind = 'config' | 'feature_flag';

export interface GrantInput {
  user_id?: number;
  group_id?: number;
  scope_id?: number;
  key_type?: ResourceKind;
  key_id?: number;
  action: Permission;
}
export interface Grant extends GrantInput { id: number }
export interface Group { id: number; name: string; member_ids: number[]; revision: number }
export interface Access { full: boolean; grants: Grant[] }
export interface Step { percentage: number; wait_seconds: number }
export interface Policy { id: number; name: string; steps: Step[] }
export interface Rollout {
  key_id: number;
  run_id: number;
  policy_name: string;
  steps: Step[];
  status: 'running' | 'completed' | 'canceled';
  next_step: number;
  due_at: string | null;
  approved_by: number | null;
}

export const permissionLabels: Record<Permission, string> = {
  read: 'Чтение', create: 'Создание', update: 'Изменение', delete: 'Удаление', approve: 'Подтверждение раскатки',
};

/**
 * Возвращает текст ошибки операции в админке.
 * @param error Ошибка запроса или обработки ответа.
 * @param fallback Сообщение для прочих ошибок.
 * @returns Сообщение пользователю.
 */
export function advancedError(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) { return fallback; }
  if (error.status === 401) { return 'Сессия истекла. Войдите в HireNoon.'; }
  if (error.status === 403) { return 'У вас нет прав на это действие.'; }
  if (error.status === 404) { return 'Запись больше недоступна. Обновите список.'; }
  if (error.status === 409) { return 'Данные изменились или такая запись уже есть. Обновите список.'; }
  if (error.status === 422) { return 'Проверьте поля формы и указанные ID.'; }
  return fallback;
}

/**
 * Читает данные административного API.
 * @param method HTTP-метод.
 * @param path Путь относительно административного API.
 * @param body Данные для записи, если нужны.
 * @param signal Сигнал отмены запроса.
 * @returns Содержимое ответа.
 */
async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return await onlineConfRequest(method, path, body, signal) as T;
}

export const getAccess = (): Promise<Access> => request('GET', '/access');
export const getGroups = (): Promise<Group[]> => request('GET', '/groups');
export const saveGroup = (data: Omit<Group, 'id' | 'revision'>, previous?: Pick<Group, 'id' | 'revision'>): Promise<Group> =>
  previous === undefined
    ? request('POST', '/groups', data)
    : request('PUT', `/groups/${previous.id}`, { ...data, revision: previous.revision });
export const deleteGroup = (id: number): Promise<void> => request('DELETE', `/groups/${id}`);
export const getGrants = (): Promise<Grant[]> => request('GET', '/grants');
export const grantPermission = (data: GrantInput): Promise<Grant> => request('POST', '/grants', data);
export const revokePermission = (id: number): Promise<void> => request('DELETE', `/grants/${id}`);

export const getPolicies = (): Promise<Policy[]> => request('GET', '/rollout-policies');
export const savePolicy = (data: Omit<Policy, 'id'>, id?: number): Promise<Policy> => id === undefined
  ? request('POST', '/rollout-policies', data) : request('PUT', `/rollout-policies/${id}`, data);
export const deletePolicy = (id: number): Promise<void> => request('DELETE', `/rollout-policies/${id}`);
export const getRollout = (id: number, signal?: AbortSignal): Promise<Rollout | null> =>
  request('GET', `/flags/${id}/rollout`, undefined, signal);
export const startRollout = (id: number, policyId: number): Promise<Rollout> => request('POST', `/flags/${id}/rollout`, {
  policy_id: policyId,
});
export const approveRollout = (rollout: Rollout): Promise<Rollout> => request('POST', `/flags/${rollout.key_id}/rollout/approve`, {
  run_id: rollout.run_id,
  step: rollout.next_step,
});
export const cancelRollout = (rollout: Rollout): Promise<Rollout> => request('POST', `/flags/${rollout.key_id}/rollout/cancel`, {
  run_id: rollout.run_id,
});
