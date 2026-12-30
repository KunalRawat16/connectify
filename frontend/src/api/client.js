const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/$/, '');
export const TOKEN_STORAGE_KEY = 'connectify_access_token';

const unauthorizedListeners = new Set();

export function onUnauthorized(listener) {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function notifyUnauthorized(reason = 'Your session has expired. Please sign in again.') {
  unauthorizedListeners.forEach((listener) => {
    try {
      listener(reason);
    } catch {
      // Isolate subscriber errors
    }
  });
}

export function parseJwtPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export function getTokenExpiresAtMs(token) {
  const payload = parseJwtPayload(token);
  if (!payload || typeof payload.exp !== 'number') return null;
  return payload.exp * 1000;
}

export function isTokenExpired(token, skewMs = 0) {
  const payload = parseJwtPayload(token);
  if (!payload || !payload.sub || typeof payload.exp !== 'number') {
    return true;
  }
  return payload.exp * 1000 <= Date.now() + skewMs;
}

export function resolveAttachmentUrl(attachmentUrl) {
  if (!attachmentUrl) return '';
  if (/^https?:\/\//i.test(attachmentUrl)) return attachmentUrl;
  return `${API_BASE_URL}${attachmentUrl.startsWith('/') ? '' : '/'}${attachmentUrl}`;
}

export class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
}

function extractErrorMessage(data, fallback) {
  if (!data) return fallback;
  if (typeof data.detail === 'string') return data.detail;
  if (Array.isArray(data.detail) && data.detail.length > 0) {
    return data.detail
      .map((item) => item?.msg?.replace(/^Value error,\s*/i, '') || 'Validation error')
      .join(' ');
  }
  return fallback;
}

export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, token = getStoredToken(), headers = {} } = options;

  if (token && isTokenExpired(token)) {
    const expiredMessage = 'Your session has expired. Please sign in again.';
    notifyUnauthorized(expiredMessage);
    throw new ApiError(expiredMessage, 401);
  }

  const requestHeaders = {
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...headers,
  };

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: requestHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Unable to reach the server. Please check your connection.', 0);
  }

  if (response.status === 204) {
    return null;
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const message = extractErrorMessage(data, `Request failed with status ${response.status}.`);
    if (response.status === 401 && token) {
      notifyUnauthorized('Your session has expired. Please sign in again.');
    }
    throw new ApiError(message, response.status, data);
  }

  return data;
}

export const authApi = {
  register: (payload) =>
    apiRequest('/api/auth/register', { method: 'POST', body: payload, token: null }),

  login: (payload) =>
    apiRequest('/api/auth/login', { method: 'POST', body: payload, token: null }),

  googleLogin: (payload) =>
    apiRequest('/api/auth/google', {
      method: 'POST',
      body: typeof payload === 'string' ? { credential: payload } : payload,
      token: null,
    }),

  me: () => apiRequest('/api/auth/me'),

  logout: () => apiRequest('/api/auth/logout', { method: 'POST' }),
};

export const usersApi = {
  getMe: () => apiRequest('/api/users/me'),

  updateMe: (payload) =>
    apiRequest('/api/users/me', {
      method: 'PATCH',
      body: payload,
    }),

  search: ({ query = '', onlineOnly = false, limit = 12, offset = 0 } = {}) => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('search', query.trim());
    if (onlineOnly) params.set('online_only', 'true');
    params.set('limit', String(limit));
    params.set('offset', String(offset));
    return apiRequest(`/api/users?${params.toString()}`);
  },

  getById: (userId) => apiRequest(`/api/users/${userId}`),
};

export const conversationsApi = {
  list: () => apiRequest('/api/conversations'),

  createDirect: (recipientId) =>
    apiRequest('/api/conversations', {
      method: 'POST',
      body: { recipient_id: recipientId },
    }),

  createGroup: ({ name, memberIds }) =>
    apiRequest('/api/conversations/group', {
      method: 'POST',
      body: { name, member_ids: memberIds },
    }),

  getById: (conversationId) => apiRequest(`/api/conversations/${conversationId}`),

  renameGroup: (conversationId, name) =>
    apiRequest(`/api/conversations/${conversationId}`, {
      method: 'PATCH',
      body: { name },
    }),

  addGroupMembers: (conversationId, memberIds) =>
    apiRequest(`/api/conversations/${conversationId}/members`, {
      method: 'POST',
      body: { member_ids: memberIds },
    }),

  removeGroupMember: (conversationId, userId) =>
    apiRequest(`/api/conversations/${conversationId}/members/${userId}`, {
      method: 'DELETE',
    }),

  getMessages: (conversationId, { limit = 30, before, beforeId } = {}) => {
    const params = new URLSearchParams();
    params.set('limit', String(limit));
    if (before) params.set('before', before);
    if (beforeId) params.set('before_id', beforeId);
    return apiRequest(`/api/conversations/${conversationId}/messages?${params.toString()}`);
  },

  sendMessage: (conversationId, payload) => {
    const body =
      typeof payload === 'string'
        ? { content: payload }
        : {
            content: payload.content || '',
            message_type: payload.message_type || 'text',
            attachment_url: payload.attachment_url || null,
            attachment_name: payload.attachment_name || null,
            attachment_mime_type: payload.attachment_mime_type || null,
            attachment_size: payload.attachment_size ?? null,
          };
    return apiRequest(`/api/conversations/${conversationId}/messages`, {
      method: 'POST',
      body,
    });
  },

  markRead: (conversationId) =>
    apiRequest(`/api/conversations/${conversationId}/read`, {
      method: 'POST',
    }),

  deleteMessage: (conversationId, messageId) =>
    apiRequest(`/api/conversations/${conversationId}/messages/${messageId}`, {
      method: 'DELETE',
    }),
};

export const uploadsApi = {
  uploadFile: (file, onProgress) =>
    new Promise((resolve, reject) => {
      const token = getStoredToken();
      if (!token || isTokenExpired(token)) {
        const expiredMessage = 'Your session has expired. Please sign in again.';
        notifyUnauthorized(expiredMessage);
        reject(new ApiError(expiredMessage, 401));
        return;
      }

      const formData = new FormData();
      formData.append('file', file);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE_URL}/api/uploads`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && onProgress) {
          onProgress(Math.round((event.loaded / event.total) * 100));
        }
      };

      xhr.onload = () => {
        let data = null;
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          if (xhr.status === 401) {
            notifyUnauthorized('Your session has expired. Please sign in again.');
          }
          reject(
            new ApiError(
              extractErrorMessage(data, `Upload failed with status ${xhr.status}.`),
              xhr.status,
              data,
            ),
          );
        }
      };

      xhr.onerror = () => {
        reject(new ApiError('Network error while uploading file.', 0));
      };

      xhr.send(formData);
    }),
};
