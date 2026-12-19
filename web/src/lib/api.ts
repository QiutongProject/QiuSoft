import type {
  AdminStats,
  AdminUser,
  AppDetail,
  AppInput,
  AppSummary,
  AssetInput,
  AuthLimits,
  OssStatus,
  OssUpload,
  OssUploadTicket,
  Release,
  ReleaseInput,
  SiteSettings,
  UpdateItem,
  Upload,
} from './types';

let csrfToken = '';

export function setCsrfToken(token: string | null | undefined) {
  csrfToken = token || '';
}

export function getCsrfToken() {
  return csrfToken;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(message: string, status = 0, code = 'REQUEST_FAILED', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function notifyUnauthorized() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('softdock:unauthorized'));
  }
}

function statusMessage(status: number): string {
  if (status === 400) return '请求内容有误，请检查后重试。';
  if (status === 401) return '登录状态已失效，请重新登录。';
  if (status === 403) return '没有权限执行此操作，请刷新页面后重试。';
  if (status === 404) return '请求的内容不存在或已被移除。';
  if (status === 409) return '操作与现有数据冲突，请检查后重试。';
  if (status === 413) return '文件太大，超出了上传限制。';
  if (status === 415) return '不支持的文件类型。';
  if (status === 429) return '操作过于频繁，请稍后再试。';
  if (status >= 500) return '服务器暂时开小差了，请稍后再试。';
  return '请求失败，请稍后重试。';
}

interface RawRequestOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  csrf?: boolean;
  handleUnauthorized?: boolean;
}

async function rawRequest<T>(path: string, options: RawRequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  if (options.csrf && csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method || 'GET',
      headers,
      body,
      signal: options.signal,
      credentials: 'same-origin',
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    throw new ApiError('网络连接失败，请检查网络后重试。', 0, 'NETWORK_ERROR');
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    const errorPayload = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)
      ?.error;
    if (response.status === 401 && options.handleUnauthorized) notifyUnauthorized();
    throw new ApiError(
      errorPayload?.message || statusMessage(response.status),
      response.status,
      errorPayload?.code || 'REQUEST_FAILED',
      errorPayload?.details,
    );
  }

  return data as T;
}

/** Public API request. */
export function publicRequest<T>(path: string, signal?: AbortSignal): Promise<T> {
  return rawRequest<T>(path, { signal });
}

interface AdminRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Set false for login and the session probe (no CSRF header, no unauthorized event). */
  auth?: boolean;
}

export function adminRequest<T>(path: string, options: AdminRequestOptions = {}): Promise<T> {
  const method = options.method || 'GET';
  const mutating = method !== 'GET';
  const auth = options.auth !== false;
  return rawRequest<T>(path, {
    method,
    body: options.body,
    signal: options.signal,
    csrf: auth && mutating,
    handleUnauthorized: auth && path !== '/admin/login',
  });
}

function parseUploadError(status: number, text: string): { message: string; code: string; details?: unknown } {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: string; code?: string; details?: unknown } };
    if (parsed?.error?.message) {
      return {
        message: parsed.error.message,
        code: parsed.error.code || 'UPLOAD_FAILED',
        details: parsed.error.details,
      };
    }
  } catch {
    /* ignore non-JSON error bodies */
  }
  return { message: statusMessage(status), code: 'UPLOAD_FAILED' };
}

/** Upload an image or package with progress reporting. */
export function uploadFile(
  file: File,
  kind: 'image' | 'package',
  onProgress?: (percent: number) => void,
): Promise<Upload> {
  return new Promise<Upload>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/admin/uploads');
    xhr.setRequestHeader('Accept', 'application/json');
    if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
    xhr.responseType = 'text';

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onerror = () => reject(new ApiError('上传失败，网络连接中断，请重试。', 0, 'NETWORK_ERROR'));
    xhr.onabort = () => reject(new ApiError('上传已取消。', 0, 'UPLOAD_ABORTED'));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const data = JSON.parse(xhr.responseText) as { upload: Upload };
          onProgress?.(100);
          resolve(data.upload);
        } catch {
          reject(new ApiError('上传响应解析失败，请重试。', 0, 'UPLOAD_FAILED'));
        }
        return;
      }
      if (xhr.status === 401) notifyUnauthorized();
      const parsed = parseUploadError(xhr.status, xhr.responseText);
      reject(new ApiError(parsed.message, xhr.status, parsed.code, parsed.details));
    };

    const form = new FormData();
    form.append('kind', kind);
    form.append('file', file);
    xhr.send(form);
  });
}

function parseOssPutError(status: number, text: string): string {
  if (status === 0) return '无法连接阿里云 OSS，请检查网络或跨域配置后重试。';
  const message = /<Message>([^<]*)<\/Message>/.exec(text)?.[1];
  if (status === 403) return 'OSS 上传签名无效或已过期，请重新选择文件后重试。';
  if (message) return `上传到 OSS 失败：${message.trim().slice(0, 140)}`;
  return `上传到 OSS 失败（HTTP ${status}），请稍后重试。`;
}

/**
 * Upload package bytes directly to OSS with the presigned ticket returned by
 * POST /api/admin/oss/upload-url. Only the ticket headers may be sent (the
 * Content-Type is part of the signature).
 */
export function putFileToOss(
  ticket: OssUploadTicket,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', ticket.uploadUrl);
    for (const [name, value] of Object.entries(ticket.headers)) {
      xhr.setRequestHeader(name, value);
    }
    xhr.responseType = 'text';

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onerror = () =>
      reject(new ApiError('无法连接阿里云 OSS，请检查网络或跨域配置后重试。', 0, 'OSS_UPLOAD_FAILED'));
    xhr.onabort = () => reject(new ApiError('上传已取消。', 0, 'UPLOAD_ABORTED'));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
        return;
      }
      reject(new ApiError(parseOssPutError(xhr.status, xhr.responseText), xhr.status, 'OSS_UPLOAD_FAILED'));
    };
    xhr.send(file);
  });
}

/* ----------------------------- Public API ----------------------------- */

export interface SessionResponse {
  authenticated: boolean;
  user?: AdminUser;
  csrfToken?: string;
  limits?: AuthLimits;
  oss?: OssStatus;
}

export const publicApi = {
  site: (signal?: AbortSignal) => publicRequest<{ settings: SiteSettings }>('/site', signal),
  apps: (signal?: AbortSignal) => publicRequest<{ items: AppSummary[]; total: number }>('/apps', signal),
  app: (slug: string, signal?: AbortSignal) =>
    publicRequest<{ app: AppDetail }>(`/apps/${encodeURIComponent(slug)}`, signal),
  updates: (limit = 30, signal?: AbortSignal) =>
    publicRequest<{ items: UpdateItem[] }>(`/updates?limit=${limit}`, signal),
};

/* ------------------------------ Admin API ----------------------------- */

export const adminApi = {
  session: (signal?: AbortSignal) =>
    adminRequest<SessionResponse>('/admin/session', { auth: false, signal }),
  login: (username: string, password: string) =>
    adminRequest<{ user: AdminUser; csrfToken: string }>('/admin/login', {
      method: 'POST',
      body: { username, password },
      auth: false,
    }),
  logout: () => adminRequest<{ ok: true }>('/admin/logout', { method: 'POST' }),

  stats: (signal?: AbortSignal) => adminRequest<AdminStats>('/admin/stats', { signal }),
  apps: (signal?: AbortSignal) => adminRequest<{ items: AppSummary[] }>('/admin/apps', { signal }),
  app: (id: string, signal?: AbortSignal) =>
    adminRequest<{ app: AppDetail }>(`/admin/apps/${encodeURIComponent(id)}`, { signal }),
  createApp: (input: AppInput) =>
    adminRequest<{ app: AppDetail }>('/admin/apps', { method: 'POST', body: input }),
  updateApp: (id: string, input: Partial<AppInput>) =>
    adminRequest<{ app: AppDetail }>(`/admin/apps/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: input,
    }),
  deleteApp: (id: string) =>
    adminRequest<{ ok: true }>(`/admin/apps/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  createRelease: (appId: string, input: ReleaseInput) =>
    adminRequest<{ release: Release; app: AppDetail }>(`/admin/apps/${encodeURIComponent(appId)}/releases`, {
      method: 'POST',
      body: input,
    }),
  updateRelease: (releaseId: string, input: ReleaseInput) =>
    adminRequest<{ release: Release; app: AppDetail }>(`/admin/releases/${encodeURIComponent(releaseId)}`, {
      method: 'PUT',
      body: input,
    }),
  deleteRelease: (releaseId: string) =>
    adminRequest<{ ok: true }>(`/admin/releases/${encodeURIComponent(releaseId)}`, { method: 'DELETE' }),

  deleteUpload: (uploadId: string) =>
    adminRequest<{ ok: true }>(`/admin/uploads/${encodeURIComponent(uploadId)}`, { method: 'DELETE' }),

  ossUploadUrl: (appId: string, fileName: string, size: number) =>
    adminRequest<{ upload: OssUploadTicket }>('/admin/oss/upload-url', {
      method: 'POST',
      body: { appId, fileName, size },
    }),
  ossComplete: (uploadId: string, sha256: string) =>
    adminRequest<{ upload: OssUpload }>('/admin/oss/complete', {
      method: 'POST',
      body: { uploadId, sha256 },
    }),

  getSettings: (signal?: AbortSignal) => adminRequest<{ settings: SiteSettings }>('/admin/settings', { signal }),
  updateSettings: (input: Partial<SiteSettings>) =>
    adminRequest<{ settings: SiteSettings }>('/admin/settings', { method: 'PUT', body: input }),

  changePassword: (currentPassword: string, newPassword: string) =>
    adminRequest<{ ok: true }>('/admin/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    }),
};

export function assetDownloadUrl(assetId: string): string {
  return `/api/download/${encodeURIComponent(assetId)}`;
}

export type { AssetInput };
