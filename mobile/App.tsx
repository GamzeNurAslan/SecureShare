import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  StatusBar as NativeStatusBar,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import * as SecureStore from "expo-secure-store";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import { BlurTargetView, BlurView } from "expo-blur";
import { StatusBar } from "expo-status-bar";
import { API_URL } from "./services/api";
import { normalizeFileName } from "./services/fileNames";
import FileDetailScreen, {
  type MobileFile,
} from "./components/FileDetailScreen";
import FileHistoryModal from "./components/FileHistoryModal";
import MobileFilePreviewModal from "./components/MobileFilePreviewModal";
import { downloadSecureFile } from "./services/downloadFile";

const TOKEN_KEY = "secureshare-token";

type FileItem = MobileFile;
type AuthMode = "login" | "register" | "forgot" | "reset";
type FilePermission = {
  user_id: string;
  email: string;
  can_read: boolean;
  can_download: boolean;
  expires_at: string | null;
};
type PermissionUser = { id: string; email: string };

function getTokenUserId(token: string | null) {
  if (!token) return null;

  try {
    const payload = token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/");
    if (!payload) return null;

    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let bits = 0;
    let buffer = 0;
    let decoded = "";

    for (const character of payload.replace(/=+$/, "")) {
      const value = alphabet.indexOf(character);
      if (value < 0) return null;
      buffer = (buffer << 6) | value;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        decoded += String.fromCharCode((buffer >> bits) & 255);
        buffer &= (1 << bits) - 1;
      }
    }

    const claims = JSON.parse(decoded);
    return typeof claims.sub === "string" ? claims.sub : null;
  } catch {
    return null;
  }
}

function getInitialResetToken() {
  if (Platform.OS !== "web") return "";

  const params = new URLSearchParams(window.location.search);
  return params.get("token") || params.get("resetToken") || "";
}

class RequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "RequestError";
    this.status = status;
    Object.setPrototypeOf(this, RequestError.prototype);
  }
}

async function saveToken(token: string) {
  if (Platform.OS === "web") {
    window.localStorage.setItem(TOKEN_KEY, token);
  } else {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  }
}

async function getToken() {
  if (Platform.OS === "web") {
    return window.localStorage.getItem(TOKEN_KEY);
  }

  return SecureStore.getItemAsync(TOKEN_KEY);
}

async function removeToken() {
  if (Platform.OS === "web") {
    window.localStorage.removeItem(TOKEN_KEY);
  } else {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  }
}

async function requestApi(path: string, options: RequestInit = {}) {
  let response: Response;

  try {
    response = await fetch(`${API_URL}${path}`, options);
  } catch {
    throw new RequestError(
      0,
      "Sunucuya bağlanılamadı. Backend'in çalıştığını ve API adresini kontrol edin."
    );
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new RequestError(
      response.status,
      data.error ||
        data.message ||
        `İşlem başarısız oldu. Kod: ${response.status}`
    );
  }

  return data;
}

function formatSize(bytes?: number | string) {
  const numericBytes = Number(bytes);
  if (!Number.isFinite(numericBytes) || numericBytes <= 0) {
    return "Boyut bilinmiyor";
  }
  if (numericBytes < 1024) return `${numericBytes} B`;
  if (numericBytes < 1024 * 1024) return `${(numericBytes / 1024).toFixed(1)} KB`;
  return `${(numericBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatFileDate(value?: string) {
  if (!value) return "Tarih bilinmiyor";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Tarih bilinmiyor"
    : date.toLocaleDateString("tr-TR");
}

function formatFileDateTime(value?: string) {
  if (!value) return "Tarih bilgisi yok";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Tarih bilgisi yok"
    : date.toLocaleString("tr-TR");
}

function getFileTypeLabel(fileName: string) {
  const extension = fileName.split(".").pop();
  return extension && extension !== fileName ? extension.toUpperCase() : "DOSYA";
}

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const ALLOWED_FILE_TYPES: Record<string, string[]> = {
  pdf: ["application/pdf"],
  png: ["image/png"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  txt: ["text/plain"],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
  xlsx: [
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ],
};

function getFileExtension(fileName: string) {
  const extension = fileName.split(".").pop()?.toLowerCase();
  return extension && extension !== fileName.toLowerCase() ? extension : "";
}

function isSupportedFileType(fileName: string, mimeType?: string | null) {
  const extension = getFileExtension(fileName);
  const allowedMimes = ALLOWED_FILE_TYPES[extension];

  if (!allowedMimes) {
    return false;
  }

  return (
    !mimeType ||
    mimeType === "application/octet-stream" ||
    allowedMimes.includes(mimeType)
  );
}

export default function App() {
  const { width: viewportWidth } = useWindowDimensions();
  const isCompactViewport = viewportWidth < 420;
  const isNarrowViewport = viewportWidth < 760;
  const [token, setToken] = useState<string | null>(null);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<FileItem | null>(null);
  const [previewFile, setPreviewFile] = useState<FileItem | null>(null);
  const [selectedHistoryFile, setSelectedHistoryFile] = useState<FileItem | null>(null);
  const [permissionsFile, setPermissionsFile] = useState<FileItem | null>(null);
  const [permissions, setPermissions] = useState<FilePermission[]>([]);
  const [permissionEmail, setPermissionEmail] = useState("");
  const [permissionUsers, setPermissionUsers] = useState<PermissionUser[]>([]);
  const [permissionSearching, setPermissionSearching] = useState(false);
  const [permissionSearchAttempted, setPermissionSearchAttempted] = useState(false);
  const [editingPermissionUserId, setEditingPermissionUserId] = useState<string | null>(null);
  const [permissionExpiresAt, setPermissionExpiresAt] = useState("");
  const [permissionCanRead, setPermissionCanRead] = useState(true);
  const [permissionCanDownload, setPermissionCanDownload] = useState(false);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [permissionSaving, setPermissionSaving] = useState(false);
  const [permissionError, setPermissionError] = useState("");
  const [permissionMessage, setPermissionMessage] = useState("");
  const permissionSearchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const permissionSearchSequence = useRef(0);
  const dashboardBlurTargetRef = useRef<View | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FileItem | null>(null);
  const [deletingFileId, setDeletingFileId] = useState<string | null>(null);
  const [downloadingFileId, setDownloadingFileId] = useState<string | null>(null);

  const [resetToken, setResetToken] = useState(getInitialResetToken);
  const [authMode, setAuthMode] = useState<AuthMode>(() =>
    resetToken ? "reset" : "login"
  );
  const registerMode = authMode === "register";
  const currentUserId = getTokenUserId(token);
  const [darkMode, setDarkMode] = useState(true);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [filesLoading, setFilesLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (Platform.OS !== "web") return;

    const styleId = "secureshare-hide-native-password-reveal";
    document.getElementById(styleId)?.remove();
    const style = document.createElement("style");
    style.id = styleId;
    style.textContent = `
      input[type="password"]::-ms-reveal,
      input[type="password"]::-ms-clear,
      input[type="password"]::-webkit-credentials-auto-fill-button {
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
    `;
    document.head.appendChild(style);

    return () => style.remove();
  }, []);

  const clearAuthState = useCallback(async () => {
    await removeToken();
    setToken(null);
    setSelectedFile(null);
    setPreviewFile(null);
    setSelectedHistoryFile(null);
    setPermissionsFile(null);
    setDeleteTarget(null);
    setFiles([]);
    setAuthMode("login");
    setResetToken("");
    setFullName("");
    setEmail("");
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setMessage("");
    setError("");
  }, []);

  const handleSessionExpired = useCallback(async () => {
    await clearAuthState();
    setError("Oturumunuz sona erdi. Lütfen yeniden giriş yapın.");
  }, [clearAuthState]);

  const colors = darkMode
    ? {
        background: "#070b1b",
        card: "#111a31",
        input: "#1a2948",
        border: "#31528b",
        text: "#f6f8ff",
        muted: "#9db0d3",
        primary: "#2f6df6",
        error: "#ff9ba8",
        success: "#70e3ab",
      }
    : {
        background: "#eef4ff",
        card: "#ffffff",
        input: "#f5f8fd",
        border: "#c6d7f5",
        text: "#14213d",
        muted: "#617596",
        primary: "#2864e9",
        error: "#b42318",
        success: "#087443",
      };

  useEffect(() => {
    if (resetToken) {
      if (Platform.OS === "web") {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
      removeToken().catch(() => {});
      return;
    }

    getToken().then((savedToken) => {
      if (savedToken) {
        setToken(savedToken);
      }
    });
  }, []);

  useEffect(() => {
    if (token) {
      loadFiles();
    }
  }, [token]);

  async function loadFiles() {
    if (!token) return;

    setFilesLoading(true);
    try {
      const data = await requestApi("/api/files", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      setFiles(Array.isArray(data) ? data : data.files || []);
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) {
        await handleSessionExpired();
        return;
      }

      setError(err instanceof Error ? err.message : "Dosyalar alınamadı.");
    } finally {
      setFilesLoading(false);
    }
  }

  async function handleForgotPassword() {
    setError("");
    setMessage("");

    const normalizedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError("Geçerli bir e-posta adresi girin.");
      return;
    }

    try {
      setLoading(true);
      const data = await requestApi("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail }),
      });
      setMessage(data.message || "E-posta adresiniz sistemde kayıtlıysa sıfırlama bağlantısı gönderildi.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bağlantı gönderilemedi.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResetPassword() {
    setError("");
    setMessage("");

    if (!resetToken) {
      setError("Sıfırlama bağlantısı geçersiz veya süresi dolmuş.");
      return;
    }

    if (
      password.length < 12 ||
      !/[a-z]/.test(password) ||
      !/[A-Z]/.test(password) ||
      !/\d/.test(password) ||
      !/[^A-Za-z0-9]/.test(password)
    ) {
      setError("Parola en az 12 karakter olmalı; büyük harf, küçük harf, rakam ve sembol içermeli.");
      return;
    }

    if (password !== confirmPassword) {
      setError("Parolalar eşleşmiyor.");
      return;
    }

    try {
      setLoading(true);
      const data = await requestApi("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: resetToken, password }),
      });
      setResetToken("");
      setAuthMode("login");
      setPassword("");
      setConfirmPassword("");
      setShowPassword(false);
      setShowConfirmPassword(false);
      setMessage(data.message || "Parolanız yenilendi. Yeni parolanızla giriş yapabilirsiniz.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Parola sıfırlanamadı.");
    } finally {
      setLoading(false);
    }
  }

  async function handleAuth() {
    if (authMode === "forgot") {
      await handleForgotPassword();
      return;
    }
    if (authMode === "reset") {
      await handleResetPassword();
      return;
    }

    setError("");
    setMessage("");

    const normalizedEmail = email.trim();

    if (!normalizedEmail || !password) {
      setError("E-posta ve parola zorunludur.");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError("Geçerli bir e-posta adresi girin.");
      return;
    }

    if (registerMode) {
      if (!fullName.trim()) {
        setError("Ad soyad zorunludur.");
        return;
      }

      if (
        password.length < 12 ||
        !/[a-z]/.test(password) ||
        !/[A-Z]/.test(password) ||
        !/\d/.test(password) ||
        !/[^A-Za-z0-9]/.test(password)
      ) {
        setError(
          "Parola en az 12 karakter olmalı; büyük harf, küçük harf, rakam ve sembol içermeli."
        );
        return;
      }

      if (password !== confirmPassword) {
        setError("Parolalar eşleşmiyor.");
        return;
      }
    }

    try {
      setLoading(true);

      const body = registerMode
        ? {
            fullName: fullName.trim(),
            email: normalizedEmail,
            password,
          }
        : {
            email: normalizedEmail,
            password,
          };

      const data = await requestApi(
        registerMode ? "/api/auth/register" : "/api/auth/login",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        },
      );

      const receivedToken = data.token || data.accessToken;

      if (registerMode && !receivedToken) {
        setAuthMode("login");
        setPassword("");
        setConfirmPassword("");
        setMessage("Hesabınız oluşturuldu. Şimdi giriş yapabilirsiniz.");
        return;
      }

      if (!receivedToken) {
        throw new Error("Sunucudan token alınamadı.");
      }

      await saveToken(receivedToken);
      setToken(receivedToken);
      setPassword("");
      setConfirmPassword("");
      setMessage("Giriş başarılı.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "İşlem başarısız oldu.");
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await clearAuthState();
  }

  async function handleUpload() {
    if (!token) return;

    try {
      setLoading(true);
      setError("");
      setMessage("");

      const result = await DocumentPicker.getDocumentAsync({
        // Expo Go's DocumentPicker cache is outside this project's FileSystem scope on Android.
        // Keep the original content:// URI so FileSystem can copy it into our own cache.
        copyToCacheDirectory: Platform.OS !== "android",
        multiple: false,
      });

      if (result.canceled || !result.assets?.length) {
        return;
      }

      const selectedFile = result.assets[0];
      const selectedName = selectedFile.name || "dosya";

      if (!isSupportedFileType(selectedName, selectedFile.mimeType)) {
        setError(
          "Bu dosya türü desteklenmiyor. PDF, PNG, JPG, TXT, DOCX veya XLSX seçin."
        );
        return;
      }

      if (selectedFile.size === 0) {
        setError("Boş dosya yüklenemez.");
        return;
      }

      if (selectedFile.size && selectedFile.size > MAX_FILE_SIZE) {
        setError("Dosya boyutu 50 MB sınırını aşamaz.");
        return;
      }

      if (Platform.OS === "web") {
        const formData = new FormData();
        const fileResponse = await fetch(selectedFile.uri);
        const blob = await fileResponse.blob();

        formData.append("file", blob, selectedName);

        await requestApi("/api/files", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: formData,
        });
      } else {
        if (!FileSystem.cacheDirectory) {
          throw new Error("Telefonda geçici dosya alanı bulunamadı.");
        }

        const safeName = selectedName.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_");
        const uploadDirectory = `${FileSystem.cacheDirectory}upload-${Date.now()}/`;
        const uploadUri = `${uploadDirectory}${safeName}`;
        let response: Awaited<ReturnType<typeof FileSystem.uploadAsync>>;

        try {
          await FileSystem.makeDirectoryAsync(uploadDirectory, { intermediates: true });
          await FileSystem.copyAsync({ from: selectedFile.uri, to: uploadUri });
          response = await FileSystem.uploadAsync(
            `${API_URL}/api/files`,
            uploadUri,
            {
              httpMethod: "POST",
              uploadType: FileSystem.FileSystemUploadType.MULTIPART,
              fieldName: "file",
              mimeType: selectedFile.mimeType || "application/octet-stream",
              headers: {
                Authorization: `Bearer ${token}`,
              },
            }
          );
        } catch (uploadError) {
          if (uploadError instanceof Error && /isn't readable|not readable/i.test(uploadError.message)) {
            throw new Error("Seçilen dosya okunamadı. Dosyayı yeniden seçip tekrar deneyin.");
          }
          throw uploadError;
        } finally {
          await FileSystem.deleteAsync(uploadDirectory, { idempotent: true }).catch(() => {});
        }

        let responseData: {
          error?: string;
          message?: string;
        } = {};
        try {
          responseData = JSON.parse(response.body || "{}");
        } catch {
          // Hata durumunda aşağıda HTTP durum kodunu göster.
        }

        if (response.status === 401) {
          await handleSessionExpired();
          return;
        }

        if (response.status < 200 || response.status >= 300) {
          throw new RequestError(
            response.status,
            responseData.error || responseData.message ||
              `Dosya yüklenemedi. Sunucu kodu: ${response.status}`
          );
        }
      }

      setMessage("Dosya başarıyla yüklendi.");
      await loadFiles();
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) {
        await handleSessionExpired();
        return;
      }

      setError(err instanceof Error ? err.message : "Dosya yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }

  async function openPermissions(file: FileItem) {
    setPermissionsFile(file);
    setPermissions([]);
    setPermissionEmail("");
    setPermissionUsers([]);
    setPermissionSearching(false);
    setPermissionSearchAttempted(false);
    setEditingPermissionUserId(null);
    setPermissionExpiresAt("");
    setPermissionCanRead(false);
    setPermissionCanDownload(false);
    setPermissionError("");
    setPermissionMessage("");
    setPermissionsLoading(true);

    try {
      const data = await requestApi(`/api/files/${file.id}/permissions`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      setPermissions(Array.isArray(data.permissions) ? data.permissions : []);
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) {
        closePermissions();
        await handleSessionExpired();
        return;
      }
      setPermissionError(err instanceof Error ? err.message : "İzinler alınamadı.");
    } finally {
      setPermissionsLoading(false);
    }
  }

  function closePermissions() {
    if (permissionSearchTimer.current) clearTimeout(permissionSearchTimer.current);
    permissionSearchSequence.current += 1;
    setPermissionSearching(false);
    setPermissionSearchAttempted(false);
    setPermissionUsers([]);
    setPermissionsFile(null);
  }

  function handlePermissionEmailChange(value: string) {
    setPermissionEmail(value);
    setPermissionUsers([]);
    setPermissionSearchAttempted(false);
    setPermissionError("");

    if (permissionSearchTimer.current) clearTimeout(permissionSearchTimer.current);
    const requestId = ++permissionSearchSequence.current;
    const query = value.trim();
    if (query.length < 3 || !token) {
      setPermissionSearching(false);
      return;
    }

    setPermissionSearching(true);
    permissionSearchTimer.current = setTimeout(async () => {
      try {
        const data = await requestApi(
          `/api/files/users/search?q=${encodeURIComponent(query)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (requestId === permissionSearchSequence.current) {
          setPermissionUsers(Array.isArray(data.users) ? data.users : []);
          setPermissionSearchAttempted(true);
        }
      } catch (err) {
        if (requestId !== permissionSearchSequence.current) return;
        if (err instanceof RequestError && err.status === 401) {
          closePermissions();
          await handleSessionExpired();
          return;
        }
        setPermissionError(err instanceof Error ? err.message : "Kullanıcılar aranamadı.");
      } finally {
        if (requestId === permissionSearchSequence.current) setPermissionSearching(false);
      }
    }, 350);
  }

  function selectPermissionUser(user: PermissionUser) {
    if (permissionSearchTimer.current) clearTimeout(permissionSearchTimer.current);
    permissionSearchSequence.current += 1;
    setPermissionEmail(user.email);
    setPermissionUsers([]);
    setPermissionSearching(false);
    setPermissionSearchAttempted(false);
    setPermissionError("");
  }

  function editPermission(permission: FilePermission) {
    setPermissionEmail(permission.email);
    setPermissionUsers([]);
    setPermissionSearchAttempted(false);
    setPermissionCanRead(permission.can_read);
    setPermissionCanDownload(permission.can_download);
    setPermissionExpiresAt(permission.expires_at
      ? (() => {
          const date = new Date(permission.expires_at as string);
          date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
          return date.toISOString().slice(0, 16);
        })()
      : "");
    setEditingPermissionUserId(permission.user_id);
    setPermissionError("");
    setPermissionMessage("");
  }

  async function handleGrantPermission() {
    if (!permissionsFile || !token) return;
    setPermissionError("");
    setPermissionMessage("");

    if (!permissionEmail.trim()) {
      setPermissionError("Paylaşacağınız kullanıcının e-posta adresini girin.");
      return;
    }
    if (!permissionCanRead && !permissionCanDownload) {
      setPermissionError("En az bir izin seçin.");
      return;
    }

    let expiresAt: string | null = null;
    if (permissionExpiresAt.trim()) {
      const localDateTime = permissionExpiresAt.trim().replace(" ", "T");
      const expirationDate = new Date(localDateTime);
      if (!Number.isFinite(expirationDate.getTime()) || expirationDate <= new Date()) {
        setPermissionError("Geçerli ve ileri bir tarih seçin.");
        return;
      }
      expiresAt = expirationDate.toISOString();
    }

    setPermissionSaving(true);
    try {
      const data = await requestApi(`/api/files/${permissionsFile.id}/permissions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: permissionEmail.trim(),
          can_read: permissionCanRead,
          can_download: permissionCanDownload,
          expires_at: expiresAt,
        }),
      });
      setPermissionEmail("");
      setPermissionUsers([]);
      setPermissionSearchAttempted(false);
      setPermissionCanRead(false);
      setPermissionCanDownload(false);
      setPermissionExpiresAt("");
      setEditingPermissionUserId(null);
      setPermissionMessage(data.message || "Paylaşım izni kaydedildi.");
      const refreshed = await requestApi(`/api/files/${permissionsFile.id}/permissions`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });
      setPermissions(Array.isArray(refreshed.permissions) ? refreshed.permissions : []);
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) {
        setPermissionsFile(null);
        await handleSessionExpired();
        return;
      }
      setPermissionError(err instanceof Error ? err.message : "Paylaşım izni verilemedi.");
    } finally {
      setPermissionSaving(false);
    }
  }

  async function handleRevokePermission(userId: string) {
    if (!permissionsFile || !token) return;
    setPermissionError("");
    try {
      const data = await requestApi(
        `/api/files/${permissionsFile.id}/permissions/${userId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      setPermissions((current) => current.filter((permission) => permission.user_id !== userId));
      setPermissionMessage(data.message || "Dosya erişim izni kaldırıldı.");
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) {
        setPermissionsFile(null);
        await handleSessionExpired();
        return;
      }
      setPermissionError(err instanceof Error ? err.message : "İzin kaldırılamadı.");
    }
  }

  async function handleDownloadFile(file: FileItem) {
    if (!token) return;
    setDownloadingFileId(file.id);
    setError("");
    setMessage("");
    try {
      const displayName = normalizeFileName(file.original_name);
      await downloadSecureFile({ token, fileId: file.id, fileName: displayName });
      setMessage(`“${displayName}” indirildi.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Dosya indirilemedi.";
      if (message.includes("Oturumunuz sona erdi")) {
        await handleSessionExpired();
        return;
      }
      setError(message);
    } finally {
      setDownloadingFileId(null);
    }
  }

  async function handleDeleteFile() {
    if (!deleteTarget || !token) return;
    const file = deleteTarget;
    setDeletingFileId(file.id);
    setError("");
    setMessage("");
    try {
      const data = await requestApi(`/api/files/${file.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      });
      setFiles((current) => current.filter((item) => item.id !== file.id));
      setDeleteTarget(null);
      setMessage(data.message || "Dosya başarıyla silindi.");
    } catch (err) {
      if (err instanceof RequestError && err.status === 401) {
        setDeleteTarget(null);
        await handleSessionExpired();
        return;
      }
      setError(err instanceof Error ? err.message : "Dosya silinemedi.");
      setDeleteTarget(null);
    } finally {
      setDeletingFileId(null);
    }
  }

  if (!token) {
    return (
      <SafeAreaView
        style={[
          styles.safeArea,
          Platform.OS === "android" && {
            paddingTop: NativeStatusBar.currentHeight ?? 24,
          },
          { backgroundColor: colors.background },
        ]}
      >
        <StatusBar
          style={darkMode ? "light" : "dark"}
        />
        <View pointerEvents="none" style={styles.authAtmosphere}>
          <View style={[styles.authGlow, styles.authGlowBlue, { opacity: darkMode ? 0.18 : 0.09 }]} />
          <View style={[styles.authGlow, styles.authGlowTeal, { opacity: darkMode ? 0.16 : 0.08 }]} />
          <View style={[styles.authStar, { top: "13%", left: "15%" }]} />
          <View style={[styles.authStar, { top: "27%", right: "16%" }]} />
          <View style={[styles.authStar, { top: "58%", left: "8%" }]} />
          <View style={[styles.authStar, { bottom: "16%", right: "11%" }]} />
        </View>
        <ScrollView contentContainerStyle={[styles.centerContent, styles.authCenterContent]}>
          <View
            style={[
              styles.card,
              styles.authCard,
              isCompactViewport && styles.authCardCompact,
              {
                backgroundColor: darkMode ? "rgba(11, 23, 46, 0.84)" : colors.card,
                borderColor: darkMode ? "rgba(113, 158, 226, 0.28)" : colors.border,
              },
            ]}
          >
            <View style={styles.header}>
              <View style={styles.authBrand}>
                <Image
                  source={require("./assets/secureshare-logo.png")}
                  style={styles.brandLogoIcon}
                  resizeMode="contain"
                  accessibilityLabel="SecureShare logosu"
                />
                <Text style={styles.logo}>
                  <Text style={{ color: "#79aaff" }}>Secure</Text>
                  <Text style={{ color: "#4de0d1" }}>Share</Text>
                </Text>
              </View>

              <TouchableOpacity
                style={[
                  styles.modeButton,
                  { borderColor: colors.border },
                ]}
                onPress={() => setDarkMode(!darkMode)}
                accessibilityRole="button"
                accessibilityLabel={darkMode ? "Açık moda geç" : "Koyu moda geç"}
              >
                <View style={styles.authModeContent}>
                  <View style={[styles.authModeDot, { backgroundColor: darkMode ? "#f5c451" : "#8ca3c7" }]} />
                  <Text style={[styles.modeText, styles.authModeText, { color: colors.text }]}>
                    {darkMode ? "Açık mod" : "Koyu mod"}
                  </Text>
                </View>
              </TouchableOpacity>
            </View>

            <Text style={[styles.badge, styles.authBadge, isCompactViewport && styles.authBadgeCompact]}>
              GÜVENLİ DOSYA PLATFORMU
            </Text>

            <Text
              style={[
                styles.title,
                styles.authTitle,
                isCompactViewport && styles.titleCompact,
                isCompactViewport && styles.authTitleCompact,
                { color: colors.text },
              ]}
            >
              {authMode === "login" ? (
                <>
                  Dosyalarınız <Text style={styles.authTitleAccent}>kontrolü</Text>{"\n"}
                  sizde
                </>
              ) : authMode === "register"
                ? "Güvenli hesabınızı oluşturun"
                : authMode === "forgot"
                  ? "Parolanızı yenileyin"
                  : authMode === "reset"
                    ? "Yeni parolanızı belirleyin"
                    : isCompactViewport
                      ? "Dosyalarınızın\nkontrolü sizde"
                      : "Dosyalarınızın kontrolü sizde"}
            </Text>

            <Text style={[styles.subtitle, styles.authSubtitle, isCompactViewport && styles.subtitleCompact, isCompactViewport && styles.authSubtitleCompact, { color: colors.muted }]}>
              {authMode === "forgot"
                ? "Hesabınıza bağlı e-posta adresini girin. Sıfırlama bağlantısını size gönderelim."
                : authMode === "reset"
                  ? "Yeni parolanız en az 12 karakter olmalı ve büyük harf, küçük harf, rakam ile sembol içermeli."
                  : "Dosyalarınızı güçlü şifreleme ile koruyun, yalnızca izin verdiğiniz kişilerle güvenle paylaşın."}
            </Text>

            {registerMode && (
              <>
                <Text style={[styles.label, styles.authLabel, { color: colors.text }]}>
                  Ad Soyad
                </Text>

                <TextInput
                  style={[
                    styles.input,
                    styles.authInput,
                    {
                      color: colors.text,
                      backgroundColor: colors.input,
                      borderColor: colors.border,
                    },
                  ]}
                  placeholder="Adınızı ve soyadınızı girin"
                  placeholderTextColor={colors.muted}
                  value={fullName}
                  onChangeText={setFullName}
                  autoCapitalize="words"
                />
              </>
            )}

            {authMode !== "reset" && (
              <>
                <Text style={[styles.label, styles.authLabel, { color: colors.text }]}>E-posta</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.authInput,
                    {
                      color: colors.text,
                      backgroundColor: colors.input,
                      borderColor: colors.border,
                    },
                  ]}
                  placeholder="ornek@email.com"
                  placeholderTextColor={colors.muted}
                  value={email}
                  onChangeText={setEmail}
                  autoCapitalize="none"
                  keyboardType="email-address"
                />
              </>
            )}

            {authMode !== "forgot" && (
              <>
                <Text style={[styles.label, styles.authLabel, { color: colors.text }]}>Parola</Text>
                <View style={[styles.passwordField, styles.authPasswordField, { backgroundColor: colors.input, borderColor: colors.border }]}>
                  <TextInput
                    style={[styles.passwordFieldInput, styles.authPasswordFieldInput, { color: colors.text }]}
                    placeholder={authMode === "reset" ? "Yeni parolanızı girin" : "Parolanızı girin"}
                    placeholderTextColor={colors.muted}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    style={[styles.passwordToggle, { borderColor: colors.border }]}
                    onPress={() => setShowPassword((visible) => !visible)}
                    accessibilityRole="button"
                    accessibilityLabel={showPassword ? "Parolayı gizle" : "Parolayı göster"}
                    accessibilityState={{ selected: showPassword }}
                  >
                    <PasswordVisibilityIcon visible={showPassword} color={colors.text} />
                  </TouchableOpacity>
                </View>
              </>
            )}

            {(authMode === "register" || authMode === "reset") && (
              <>
                <Text style={[styles.label, { color: colors.text }]}>Parola Tekrar</Text>
                <View style={[styles.passwordField, { backgroundColor: colors.input, borderColor: colors.border }]}>
                  <TextInput
                    style={[styles.passwordFieldInput, { color: colors.text }]}
                    placeholder={authMode === "reset" ? "Yeni parolanızı tekrar girin" : "Parolanızı tekrar girin"}
                    placeholderTextColor={colors.muted}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    secureTextEntry={!showConfirmPassword}
                    autoCapitalize="none"
                  />
                  <TouchableOpacity
                    style={[styles.passwordToggle, { borderColor: colors.border }]}
                    onPress={() => setShowConfirmPassword((visible) => !visible)}
                    accessibilityRole="button"
                    accessibilityLabel={showConfirmPassword ? "Tekrar parolasını gizle" : "Tekrar parolasını göster"}
                    accessibilityState={{ selected: showConfirmPassword }}
                  >
                    <PasswordVisibilityIcon visible={showConfirmPassword} color={colors.text} />
                  </TouchableOpacity>
                </View>
              </>
            )}

            {!!error && (
              <Text accessibilityRole="alert" style={[styles.error, { color: colors.error }]}>
                {error}
              </Text>
            )}
            {!!message && (
              <Text accessibilityRole="alert" style={[styles.success, { color: colors.success }]}>
                {message}
              </Text>
            )}

            <TouchableOpacity
              style={[
                styles.primaryButton,
                styles.authPrimaryButton,
                isCompactViewport && styles.primaryButtonCompact,
                isCompactViewport && styles.authPrimaryButtonCompact,
                { backgroundColor: colors.primary },
              ]}
              onPress={handleAuth}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={[styles.buttonText, isCompactViewport && styles.buttonTextCompact]}>
                  {authMode === "register"
                    ? "Hesap Oluştur"
                    : authMode === "forgot"
                      ? "Sıfırlama bağlantısı iste"
                      : authMode === "reset"
                        ? "Parolayı yenile"
                        : "Giriş Yap"}
                </Text>
              )}
            </TouchableOpacity>

            {authMode === "login" ? (
              <View style={styles.authLinksRow}>
                <TouchableOpacity
                  onPress={() => {
                    setAuthMode("register");
                    setError("");
                    setMessage("");
                  }}
                  accessibilityRole="button"
                >
                  <Text style={[styles.authFooterLink, { color: colors.muted }]}>
                    Hesabınız yok mu? <Text style={{ color: colors.primary, fontWeight: "800" }}>Kayıt olun</Text>
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => {
                    setAuthMode("forgot");
                    setError("");
                    setMessage("");
                  }}
                  accessibilityRole="button"
                >
                  <Text style={[styles.authFooterLink, { color: colors.muted }]}>Şifremi unuttum</Text>
                </TouchableOpacity>
              </View>
            ) : authMode === "register" ? (
              <>
                <TouchableOpacity
                  onPress={() => {
                    setAuthMode(registerMode ? "login" : "register");
                    setError("");
                    setMessage("");
                  }}
                  accessibilityRole="button"
                >
                  <Text style={[styles.switchText, { color: colors.primary }]}>
                    {registerMode
                      ? "Zaten hesabınız var mı? Giriş yapın"
                      : "Hesabınız yok mu? Kayıt olun"}
                  </Text>
                </TouchableOpacity>
                {!registerMode && (
                  <TouchableOpacity
                    onPress={() => {
                      setAuthMode("forgot");
                      setError("");
                      setMessage("");
                    }}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.switchText, { color: colors.primary, marginTop: 12 }]}>
                      Şifremi unuttum
                    </Text>
                  </TouchableOpacity>
                )}
              </>
            ) : (
              <TouchableOpacity
                onPress={() => {
                  setAuthMode("login");
                  setError("");
                  setMessage("");
                }}
                accessibilityRole="button"
              >
                <Text style={[styles.switchText, { color: colors.primary }]}>
                  Giriş ekranına dön
                </Text>
              </TouchableOpacity>
            )}
            {authMode === "login" && (
              <View style={styles.authSecurityNote}>
                <View style={styles.authSecurityDivider} />
                <Text style={styles.authSecurityText}>Uçtan uca şifreleme ile korunur</Text>
              </View>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (selectedFile) {
    return (
      <>
        <StatusBar
          style={darkMode ? "light" : "dark"}
        />
        <View
          style={[
            styles.detailScreenInset,
            Platform.OS === "android" && {
              paddingTop: NativeStatusBar.currentHeight ?? 24,
            },
            { backgroundColor: colors.background },
          ]}
        >
          <FileDetailScreen
            token={token}
            fileId={selectedFile.id}
            onBack={() => setSelectedFile(null)}
            onSessionExpired={handleSessionExpired}
          />
        </View>
      </>
    );
  }

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        Platform.OS === "android" && {
          paddingTop: NativeStatusBar.currentHeight ?? 24,
        },
        { backgroundColor: colors.background },
      ]}
    >
      <StatusBar
        style={darkMode ? "light" : "dark"}
      />
      <BlurTargetView ref={dashboardBlurTargetRef} style={styles.dashboardBlurTarget}>
      <ScrollView contentContainerStyle={[styles.dashboard, isCompactViewport && styles.dashboardCompact]}>
        <View style={[styles.dashboardHeader, isCompactViewport && styles.dashboardHeaderCompact]}>
          <View style={[styles.brand, isCompactViewport && styles.brandCompact]}>
            <Image
              source={require("./assets/secureshare-logo.png")}
              style={[styles.brandLogoIcon, isCompactViewport && styles.brandLogoIconCompact]}
              resizeMode="contain"
              accessibilityLabel="SecureShare logosu"
            />
            <Text style={[styles.logo, isCompactViewport && styles.logoCompact]}>SecureShare</Text>
          </View>

          <View style={[styles.actions, isCompactViewport && styles.actionsCompact]}>
            <TouchableOpacity
              style={[
                styles.headerActionButton,
                isCompactViewport && styles.headerActionButtonCompact,
                { backgroundColor: colors.primary },
              ]}
              onPress={() => setDarkMode(!darkMode)}
              accessibilityRole="button"
              accessibilityLabel={darkMode ? "Açık moda geç" : "Koyu moda geç"}
            >
              <Text style={[styles.headerActionText, isCompactViewport && styles.headerActionTextCompact]}>
                {darkMode ? "☀️ Açık mod" : "🌙 Koyu mod"}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.headerActionButton, isCompactViewport && styles.headerActionButtonCompact, { backgroundColor: colors.primary }]}
              onPress={handleLogout}
              accessibilityRole="button"
            >
              <Text style={[styles.headerActionText, isCompactViewport && styles.headerActionTextCompact]}>Çıkış Yap</Text>
            </TouchableOpacity>
          </View>
        </View>

        <View
          style={[
            styles.hero,
            isCompactViewport && styles.heroCompact,
            {
              backgroundColor: colors.card,
              borderColor: colors.border,
            },
          ]}
        >
          <Text style={[styles.badge, isCompactViewport && styles.heroBadgeCompact]}>GÜVENLİ DOSYA YÖNETİMİ</Text>

          <Text style={[styles.heroTitle, isCompactViewport && styles.heroTitleCompact, { color: colors.text }]}>
            Dosyalarım
          </Text>

          <Text style={[styles.subtitle, isCompactViewport && styles.subtitleCompact, { color: colors.muted }]}>
            Şifrelenmiş dosyalarınızı güvenle yönetin ve paylaşın.
          </Text>

          <TouchableOpacity
            style={[
              styles.primaryButton,
              isCompactViewport && styles.primaryButtonCompact,
              { backgroundColor: colors.primary },
            ]}
            onPress={handleUpload}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#ffffff" />
            ) : (
              <Text style={[styles.buttonText, isCompactViewport && styles.buttonTextCompact]}>＋ Dosya Yükle</Text>
            )}
          </TouchableOpacity>

          {!!error && (
            <Text accessibilityRole="alert" style={[styles.error, { color: colors.error }]}>
              {error}
            </Text>
          )}
          {!!message && (
            <Text accessibilityRole="alert" style={[styles.success, { color: colors.success }]}>
              {message}
            </Text>
          )}
        </View>

        <View style={[styles.statCard, isCompactViewport && styles.statCardCompact, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={[styles.statIcon, isCompactViewport && styles.statIconCompact, { backgroundColor: darkMode ? "#1e3e83" : "#e1ebfb" }]}>
            <Text style={[styles.statIconText, isCompactViewport && styles.statIconTextCompact, { color: colors.primary }]}>▦</Text>
          </View>
          <View style={styles.statCopy}>
            <Text style={[styles.statLabel, isCompactViewport && styles.statLabelCompact, { color: colors.muted }]}>TOPLAM DOSYA</Text>
            <Text style={[styles.statCount, isCompactViewport && styles.statCountCompact, { color: colors.text }]}>{files.length}</Text>
          </View>
          {!isCompactViewport && (
            <Text style={[styles.statStatus, { color: colors.muted }]}>Güvenle saklanıyor</Text>
          )}
        </View>

        <View style={[styles.fileListHeading, isCompactViewport && styles.fileListHeadingCompact]}>
          <Text style={[styles.filesTitle, isCompactViewport && styles.filesTitleCompact, { color: colors.text }]}>Dosya kasanız</Text>
          <Text style={[styles.fileCount, isCompactViewport && styles.fileCountCompact, { color: colors.muted }]}>{files.length} kayıt</Text>
        </View>

        {filesLoading ? (
          <View style={styles.loadingState} accessibilityRole="progressbar">
            <ActivityIndicator color={colors.primary} />
            <Text style={[styles.empty, { color: colors.muted }]}>
              Dosyalarınız yükleniyor...
            </Text>
          </View>
        ) : files.length === 0 ? (
          <View
            style={[
              styles.emptyState,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            <Text style={styles.emptyStateIcon}>⌁</Text>
            <Text style={[styles.emptyStateTitle, { color: colors.text }]}>
              Güvenli kasanız hazır
            </Text>
            <Text style={[styles.empty, { color: colors.muted }]}>
              İlk dosyanızı şifreleyerek kasanıza ekleyin.
            </Text>
            <TouchableOpacity
              style={[styles.secondaryAction, { borderColor: colors.border }]}
              onPress={handleUpload}
              disabled={loading}
            >
              <Text
                style={[styles.secondaryActionText, { color: colors.primary }]}
              >
                İlk dosyayı yükle
              </Text>
            </TouchableOpacity>
          </View>
        ) : (
          files.map((file) => {
            const isOwner = file.owner_id === currentUserId;
            const canDownload = isOwner || Boolean(file.can_download);

            return (
              <View
                key={file.id}
                style={[
                  styles.file,
                  isCompactViewport && styles.fileCompact,
                  { backgroundColor: colors.card, borderColor: colors.border },
                ]}
              >
                <View style={[styles.fileMain, isCompactViewport && styles.fileMainCompact]}>
                  <TouchableOpacity
                    style={styles.fileSummary}
                    activeOpacity={0.8}
                    onPress={() => {
                      if (Platform.OS === "web") {
                        setSelectedFile(file);
                      } else {
                        setPreviewFile(file);
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`${normalizeFileName(file.original_name)} dosya ayrıntılarını aç`}
                  >
                    <View style={[styles.fileIconBox, isCompactViewport && styles.fileIconBoxCompact, { backgroundColor: darkMode ? "#1e3e83" : "#e1ebfb" }]}>
                      <Text style={[styles.fileIconText, { color: colors.primary }]}>
                        {getFileTypeLabel(file.original_name)}
                      </Text>
                    </View>

                    <View style={styles.fileInfo}>
                      <Text
                        style={[styles.fileName, isCompactViewport && styles.fileNameCompact, { color: colors.text }]}
                        numberOfLines={2}
                        ellipsizeMode="middle"
                      >
                        {normalizeFileName(file.original_name)}
                      </Text>
                      <Text style={[styles.fileMeta, isCompactViewport && styles.fileMetaCompact, { color: colors.muted }]}>
                        {formatSize(file.size_bytes)} · {formatFileDate(file.created_at)}
                      </Text>
                      <Text style={[styles.detailsHint, isCompactViewport && styles.detailsHintCompact, { color: colors.muted }]}>
                        {isOwner ? "Dosya sahibi sizsiniz." : "Sizinle paylaşıldı."}
                      </Text>
                    </View>
                  </TouchableOpacity>
                  <Text style={[styles.encrypted, isCompactViewport && styles.encryptedCompact]}>ŞİFRELİ</Text>
                </View>

                <View style={[styles.fileActions, isCompactViewport && styles.fileActionsCompact]}>
                  {isOwner && (
                    <FileActionButton
                      label="Paylaşım Yetkileri"
                      compact={isCompactViewport}
                      onPress={() => openPermissions(file)}
                    />
                  )}
                  {canDownload && (
                    <FileActionButton
                      label="İndir"
                      compact={isCompactViewport}
                      onPress={() => handleDownloadFile(file)}
                      disabled={downloadingFileId === file.id}
                      loading={downloadingFileId === file.id}
                    />
                  )}
                  <FileActionButton
                    label="İşlem Geçmişi"
                    compact={isCompactViewport}
                    onPress={() => setSelectedHistoryFile(file)}
                  />
                  {isOwner && (
                    <FileActionButton
                      label="Dosyayı Sil"
                    compact={isCompactViewport}
                      onPress={() => setDeleteTarget(file)}
                    />
                  )}
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
      </BlurTargetView>

      {(permissionsFile || deleteTarget || selectedHistoryFile || previewFile) && (
        <BlurView
          blurTarget={dashboardBlurTargetRef}
          intensity={65}
          tint={darkMode ? "dark" : "light"}
          blurMethod={Platform.OS === "android" ? "dimezisBlurView" : undefined}
          style={styles.dashboardBlurOverlay}
          pointerEvents="none"
        />
      )}

      <FileHistoryModal
        visible={Boolean(selectedHistoryFile)}
        token={token}
        file={selectedHistoryFile}
        darkMode={darkMode}
        onClose={() => setSelectedHistoryFile(null)}
        onSessionExpired={handleSessionExpired}
      />

      <MobileFilePreviewModal
        visible={Boolean(previewFile)}
        token={token}
        file={previewFile}
        darkMode={darkMode}
        onClose={() => setPreviewFile(null)}
        onOpenDetails={() => {
          if (previewFile) setSelectedFile(previewFile);
          setPreviewFile(null);
        }}
        onSessionExpired={handleSessionExpired}
      />

      <Modal
        visible={Boolean(permissionsFile)}
        transparent
        animationType="slide"
        onRequestClose={closePermissions}
      >
        <View style={[styles.modalBackdrop, isNarrowViewport && styles.modalBackdropNarrow]}>
          <View style={[styles.permissionsModal, isNarrowViewport && styles.permissionsModalNarrow, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.modalHeader}>
              <View style={styles.modalTitleGroup}>
                <Text style={[styles.modalEyebrow, { color: colors.primary }]}>ERİŞİM KASASI</Text>
                <Text style={[styles.modalTitle, { color: colors.text }]}>Paylaşım yetkileri</Text>
                <Text style={[styles.modalSubtitle, { color: colors.muted }]}>Dosyanız için erişim izinlerini güvenle yönetin.</Text>
              </View>
              <TouchableOpacity
                style={[styles.modalClose, { borderColor: colors.border }]}
                onPress={closePermissions}
                accessibilityRole="button"
                accessibilityLabel="Paylaşım penceresini kapat"
              >
                <Text style={[styles.modalCloseLabel, { color: colors.text }]}>Kapat</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.permissionsBody} contentContainerStyle={styles.permissionsBodyContent}>
              <View style={[styles.shareFileSummary, { backgroundColor: colors.input, borderColor: colors.border }]}>
                <View style={styles.shareFileBadge}>
                  <Text style={styles.shareFileBadgeText}>▣</Text>
                </View>
                <View style={styles.shareFileInfo}>
                  <Text style={[styles.shareFileName, { color: colors.text }]} numberOfLines={2}>
                    {permissionsFile ? normalizeFileName(permissionsFile.original_name) : ""}
                  </Text>
                  <Text style={[styles.shareFileMeta, { color: colors.muted }]}>
                    {permissionsFile ? formatSize(permissionsFile.size_bytes) : ""} · {formatFileDateTime(permissionsFile?.created_at)}
                  </Text>
                </View>
              </View>

              <View style={[styles.shareGrid, isNarrowViewport && styles.shareGridNarrow]}>
                <View style={[styles.shareEditor, isNarrowViewport && styles.sharePanelNarrow, { backgroundColor: colors.input, borderColor: colors.border }]}>
                  <Text style={[styles.shareSectionTitle, { color: colors.text }]}>Yeni erişim ver</Text>
                  <Text style={[styles.shareSectionHint, { color: colors.muted }]}>
                    E-posta ile bir kullanıcı seçin ve hangi işlemleri yapabileceğini belirleyin.
                  </Text>

                  <Text style={[styles.shareLabel, { color: colors.text }]}>Kullanıcının e-posta adresi</Text>
                  <TextInput
                    style={[styles.input, styles.shareInput, { color: colors.text, backgroundColor: colors.card, borderColor: colors.border }]}
                    placeholder="Kullanıcı e-posta adresi ara"
                    placeholderTextColor={colors.muted}
                    value={permissionEmail}
                    onChangeText={handlePermissionEmailChange}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />

                  {permissionSearching && (
                    <Text style={[styles.userSearchHint, { color: colors.muted }]}>Kullanıcılar aranıyor...</Text>
                  )}
                  {permissionUsers.length > 0 && (
                    <View style={[styles.userSearchResults, { backgroundColor: colors.card, borderColor: colors.border }]}>
                      {permissionUsers.map((user) => (
                        <TouchableOpacity
                          key={user.id}
                          style={[styles.userSearchResult, { borderBottomColor: colors.border }]}
                          onPress={() => selectPermissionUser(user)}
                          accessibilityRole="button"
                        >
                          <Text style={[styles.userSearchResultText, { color: colors.text }]}>{user.email}</Text>
                          <Text style={[styles.userSearchSelect, { color: colors.primary }]}>Seç</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  )}
                  {permissionSearchAttempted && permissionEmail.trim().length >= 3 && !permissionSearching && permissionUsers.length === 0 && !permissionError && (
                    <Text style={[styles.userSearchHint, { color: colors.muted }]}>Eşleşen kullanıcı bulunamadı.</Text>
                  )}

                  <View style={styles.permissionOptions}>
                    <PermissionCheckbox
                      label="Okuma izni"
                      checked={permissionCanRead}
                      onPress={() => setPermissionCanRead((current) => !current)}
                      textColor={colors.text}
                      borderColor={colors.border}
                      activeColor={colors.primary}
                    />
                    <PermissionCheckbox
                      label="İndirme izni"
                      checked={permissionCanDownload}
                      onPress={() => setPermissionCanDownload((current) => !current)}
                      textColor={colors.text}
                      borderColor={colors.border}
                      activeColor={colors.primary}
                    />
                  </View>

                  <Text style={[styles.shareLabel, styles.expirationLabel, { color: colors.text }]}>İzin son geçerlilik tarihi</Text>
                  {Platform.OS === "web" ? (
                    React.createElement("input", {
                      type: "datetime-local",
                      value: permissionExpiresAt,
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
                        setPermissionExpiresAt(event.target.value),
                      "aria-label": "İzin son geçerlilik tarihi",
                      style: {
                        boxSizing: "border-box",
                        width: "100%",
                        minHeight: 48,
                        padding: "0 13px",
                        color: colors.text,
                        backgroundColor: colors.card,
                        border: `1px solid ${colors.border}`,
                        borderRadius: 11,
                        fontSize: 15,
                        fontFamily: "inherit",
                      },
                    })
                  ) : (
                    <TextInput
                      style={[styles.input, styles.shareInput, { color: colors.text, backgroundColor: colors.card, borderColor: colors.border }]}
                      value={permissionExpiresAt}
                      onChangeText={setPermissionExpiresAt}
                      placeholder="YYYY-AA-GG SS:DD"
                      placeholderTextColor={colors.muted}
                      keyboardType="numbers-and-punctuation"
                      autoCapitalize="none"
                    />
                  )}
                  <Text style={[styles.expirationHint, { color: colors.muted }]}>Tarih seçmezseniz izin süresiz olur.</Text>

                  <TouchableOpacity
                    style={[styles.shareSubmit, { backgroundColor: colors.primary }, (permissionSaving || permissionSearching) && styles.fileActionDisabled]}
                    onPress={handleGrantPermission}
                    disabled={permissionSaving || permissionSearching}
                    accessibilityRole="button"
                  >
                    {permissionSaving ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.buttonText}>{editingPermissionUserId ? "İzinleri Güncelle" : "İzin Ver"}</Text>}
                  </TouchableOpacity>

                  {!!permissionError && <Text style={[styles.shareFeedback, { color: colors.error, borderColor: colors.border }]}>{permissionError}</Text>}
                  {!!permissionMessage && <Text style={[styles.shareFeedback, { color: colors.success, borderColor: colors.border }]}>{permissionMessage}</Text>}
                </View>

                <View style={[styles.permissionListPanel, isNarrowViewport && styles.sharePanelNarrow, { backgroundColor: colors.input, borderColor: colors.border }]}>
                  <View style={styles.permissionListHeader}>
                    <Text style={[styles.permissionListTitle, { color: colors.text }]}>Aktif izinler</Text>
                    <View style={styles.permissionCount}>
                      <Text style={styles.permissionCountText}>{permissions.length}</Text>
                    </View>
                  </View>

                  {permissionsLoading ? (
                    <View style={[styles.permissionEmptyState, { borderColor: colors.border }]}>
                      <ActivityIndicator color={colors.primary} />
                      <Text style={[styles.permissionEmptyText, { color: colors.muted }]}>İzinler yükleniyor...</Text>
                    </View>
                  ) : permissions.length === 0 ? (
                    <View style={[styles.permissionEmptyState, { borderColor: colors.border }]}>
                      <View style={styles.permissionEmptyIcon}><Text style={styles.permissionEmptyIconText}>✦</Text></View>
                      <Text style={[styles.permissionEmptyTitle, { color: colors.text }]}>Henüz kimse eklenmedi</Text>
                      <Text style={[styles.permissionEmptyText, { color: colors.muted }]}>Dosyanın erişimi şu an yalnızca sizde.</Text>
                    </View>
                  ) : permissions.map((permission) => (
                    <View key={permission.user_id} style={[styles.permissionItem, isNarrowViewport && styles.permissionItemNarrow, { borderColor: colors.border, backgroundColor: colors.card }]}>
                      <View style={styles.permissionItemInfo}>
                        <Text style={[styles.permissionEmail, { color: colors.text }]}>{permission.email}</Text>
                        <Text style={[styles.permissionAccess, { color: colors.muted }]}>
                          Okuma {permission.can_read ? "açık" : "kapalı"} · İndirme {permission.can_download ? "açık" : "kapalı"}
                        </Text>
                        <Text style={[styles.permissionAccess, { color: colors.muted }]}>
                          {permission.expires_at ? `Bitiş: ${formatFileDateTime(permission.expires_at)}` : "Süresiz erişim"}
                        </Text>
                      </View>
                      <View style={styles.permissionActions}>
                        <TouchableOpacity
                          style={[styles.permissionActionButton, { borderColor: colors.border }]}
                          onPress={() => editPermission(permission)}
                          accessibilityRole="button"
                        >
                          <Text style={[styles.permissionActionText, { color: colors.text }]}>Düzenle</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.permissionActionButton, styles.permissionRevokeButton]}
                          onPress={() => handleRevokePermission(permission.user_id)}
                          accessibilityRole="button"
                        >
                          <Text style={styles.permissionRevokeText}>İzni kaldır</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(deleteTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteTarget(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.deleteModal, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Text style={[styles.modalTitle, { color: colors.text }]}>Dosya silinsin mi?</Text>
            <Text style={[styles.deleteMessage, { color: colors.muted }]}>
              “{deleteTarget ? normalizeFileName(deleteTarget.original_name) : ""}” dosyası ve paylaşım izinleri kalıcı olarak kaldırılacak.
            </Text>
            <View style={styles.deleteActions}>
              <TouchableOpacity
                style={[styles.deleteCancel, { borderColor: colors.border }]}
                onPress={() => setDeleteTarget(null)}
                disabled={Boolean(deletingFileId)}
              >
                <Text style={[styles.deleteCancelText, { color: colors.text }]}>Vazgeç</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.deleteConfirm}
                onPress={handleDeleteFile}
                disabled={Boolean(deletingFileId)}
              >
                {deletingFileId ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.deleteConfirmText}>Dosyayı sil</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function FileActionButton({
  label,
  onPress,
  disabled = false,
  loading = false,
  compact = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  compact?: boolean;
}) {
  return (
    <TouchableOpacity
      style={[
        styles.fileActionButton,
        compact && styles.fileActionButtonCompact,
        disabled && styles.fileActionDisabled,
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
    >
      {loading ? <ActivityIndicator size="small" color="#ffffff" /> : <Text style={[styles.fileActionText, compact && styles.fileActionTextCompact]}>{label}</Text>}
    </TouchableOpacity>
  );
}

function PermissionCheckbox({
  label,
  checked,
  onPress,
  textColor,
  borderColor,
  activeColor,
}: {
  label: string;
  checked: boolean;
  onPress: () => void;
  textColor: string;
  borderColor: string;
  activeColor: string;
}) {
  return (
    <TouchableOpacity
      style={styles.permissionCheckbox}
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
    >
      <View
        style={[
          styles.permissionCheckboxBox,
          {
            borderColor: checked ? activeColor : borderColor,
            backgroundColor: checked ? activeColor : "#f4f7ff",
          },
        ]}
      >
        {checked && <Text style={styles.permissionCheckboxMark}>✓</Text>}
      </View>
      <Text style={[styles.permissionCheckboxLabel, { color: textColor }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function PasswordVisibilityIcon({ visible, color }: { visible: boolean; color: string }) {
  return (
    <View style={styles.passwordEye}>
      <View style={[styles.passwordEyeOutline, { borderColor: color }]}>
        <View style={[styles.passwordEyePupil, { backgroundColor: color }]} />
      </View>
      {!visible && <View style={[styles.passwordEyeSlash, { backgroundColor: color }]} />}
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  detailScreenInset: {
    flex: 1,
  },
  centerContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 16,
  },
  authCenterContent: {
    zIndex: 1,
    paddingVertical: 22,
  },
  authAtmosphere: {
    ...StyleSheet.absoluteFill,
    zIndex: 0,
  },
  authGlow: {
    position: "absolute",
    width: 320,
    height: 320,
    borderRadius: 180,
  },
  authGlowBlue: {
    top: -155,
    left: "12%",
    backgroundColor: "#2f6df6",
    shadowColor: "#2f6df6",
    shadowOpacity: 0.55,
    shadowRadius: 90,
  },
  authGlowTeal: {
    right: -155,
    bottom: -165,
    backgroundColor: "#08aeb6",
    shadowColor: "#08aeb6",
    shadowOpacity: 0.5,
    shadowRadius: 100,
  },
  authStar: {
    position: "absolute",
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: "#8bc3ff",
    opacity: 0.8,
  },
  dashboard: {
    width: "100%",
    maxWidth: 1120,
    alignSelf: "center",
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 60,
  },
  dashboardCompact: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 112,
  },
  card: {
    width: "100%",
    maxWidth: 840,
    alignSelf: "center",
    padding: 42,
    borderRadius: 28,
    borderWidth: 1,
  },
  cardCompact: {
    padding: 24,
  },
  authCard: {
    maxWidth: 440,
    padding: 30,
    borderRadius: 24,
    shadowColor: "#010511",
    shadowOpacity: 0.32,
    shadowRadius: 32,
    shadowOffset: { width: 0, height: 18 },
    elevation: 14,
  },
  authCardCompact: {
    paddingHorizontal: 19,
    paddingVertical: 23,
    borderRadius: 22,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
  },
  authBrand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  brandLogoIcon: {
    width: 34,
    height: 40,
  },
  brandLogoIconCompact: {
    width: 30,
    height: 35,
  },
  logo: {
    color: "#4d91ff",
    fontSize: 25,
    fontWeight: "900",
    flexShrink: 1,
  },
  dashboardHeader: {
    minHeight: 66,
    marginBottom: 18,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 14,
  },
  dashboardHeaderCompact: {
    minHeight: 48,
    marginBottom: 14,
    alignItems: "center",
    flexDirection: "row",
    gap: 8,
  },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  brandCompact: {
    flexShrink: 1,
    gap: 7,
  },
  logoCompact: {
    fontSize: 19,
  },
  headerActionButton: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
  },
  headerActionButtonCompact: {
    minHeight: 36,
    paddingHorizontal: 9,
    borderRadius: 11,
  },
  headerActionText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "800",
  },
  headerActionTextCompact: {
    fontSize: 11,
  },
  modeButton: {
    paddingVertical: 11,
    paddingHorizontal: 15,
    borderRadius: 22,
    borderWidth: 1,
  },
  modeText: {
    fontWeight: "800",
  },
  authModeContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  authModeDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  authModeText: {
    fontSize: 12,
  },
  badge: {
    alignSelf: "flex-start",
    marginTop: 32,
    color: "#a8d4ff",
    backgroundColor: "#1b356d",
    paddingVertical: 9,
    paddingHorizontal: 15,
    borderRadius: 18,
    fontSize: 12,
    fontWeight: "900",
  },
  heroBadgeCompact: {
    marginTop: 0,
    paddingVertical: 6,
    paddingHorizontal: 10,
    fontSize: 10,
  },
  authBadge: {
    marginTop: 25,
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 16,
    fontSize: 10,
    letterSpacing: 1.2,
  },
  authBadgeCompact: {
    marginTop: 22,
    paddingVertical: 6,
    paddingHorizontal: 11,
    fontSize: 9,
  },
  title: {
    marginTop: 38,
    fontSize: 36,
    fontWeight: "900",
    flexShrink: 1,
  },
  titleCompact: {
    fontSize: 30,
    lineHeight: 36,
  },
  authTitle: {
    marginTop: 18,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.7,
  },
  authTitleCompact: {
    marginTop: 16,
    fontSize: 26,
    lineHeight: 31,
  },
  authTitleAccent: {
    color: "#5fd8db",
  },
  subtitle: {
    marginTop: 14,
    fontSize: 18,
    lineHeight: 28,
  },
  subtitleCompact: {
    marginTop: 8,
    fontSize: 15,
    lineHeight: 22,
  },
  authSubtitle: {
    marginTop: 11,
    fontSize: 14,
    lineHeight: 22,
  },
  authSubtitleCompact: {
    marginTop: 8,
    fontSize: 13,
    lineHeight: 20,
  },
  authLabel: {
    marginTop: 17,
    marginBottom: 6,
    fontSize: 13,
  },
  authInput: {
    minHeight: 50,
    borderRadius: 13,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  authPasswordField: {
    minHeight: 50,
    borderRadius: 13,
    paddingRight: 6,
  },
  authPasswordFieldInput: {
    minHeight: 48,
    paddingHorizontal: 14,
    fontSize: 15,
  },
  label: {
    marginTop: 24,
    marginBottom: 8,
    fontSize: 16,
    fontWeight: "800",
  },
  input: {
    minHeight: 58,
    borderRadius: 17,
    borderWidth: 1,
    paddingHorizontal: 18,
    fontSize: 17,
  },
  passwordField: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 17,
    borderWidth: 1,
    paddingRight: 8,
  },
  passwordFieldInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 56,
    paddingHorizontal: 18,
    fontSize: 17,
    backgroundColor: "transparent",
    borderWidth: 0,
    outlineStyle: "none",
  } as any,
  passwordToggle: {
    width: 38,
    height: 38,
    marginLeft: 6,
    borderWidth: 1,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  passwordEye: {
    width: 23,
    height: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  passwordEyeOutline: {
    width: 17,
    height: 12,
    borderWidth: 1.8,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  passwordEyePupil: {
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  passwordEyeSlash: {
    position: "absolute",
    width: 22,
    height: 1.8,
    borderRadius: 2,
    transform: [{ rotate: "-42deg" }],
  },
  primaryButton: {
    minHeight: 60,
    marginTop: 28,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonCompact: {
    minHeight: 52,
    marginTop: 18,
    borderRadius: 15,
  },
  authPrimaryButton: {
    minHeight: 52,
    marginTop: 16,
    borderRadius: 14,
  },
  authPrimaryButtonCompact: {
    minHeight: 50,
    marginTop: 14,
    borderRadius: 14,
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 19,
    fontWeight: "900",
  },
  buttonTextCompact: {
    fontSize: 16,
  },
  switchText: {
    alignSelf: "center",
    marginTop: 24,
    fontWeight: "800",
  },
  authLinksRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 17,
  },
  authFooterLink: {
    fontSize: 11,
    fontWeight: "600",
  },
  authSecurityNote: {
    alignItems: "center",
    marginTop: 18,
    paddingTop: 14,
  },
  authSecurityDivider: {
    width: "100%",
    height: 1,
    marginBottom: 13,
    backgroundColor: "rgba(132, 166, 219, 0.18)",
  },
  authSecurityText: {
    color: "#788cac",
    fontSize: 11,
  },
  error: {
    marginTop: 12,
    fontWeight: "700",
    lineHeight: 20,
  },
  success: {
    marginTop: 12,
    fontWeight: "700",
    lineHeight: 20,
  },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
  },
  actionsCompact: {
    width: "auto",
    flexDirection: "row",
    justifyContent: "flex-end",
    flexShrink: 0,
    gap: 7,
  },
  logout: {
    color: "#ff9cad",
    fontWeight: "800",
  },
  hero: {
    width: "100%",
    maxWidth: 1040,
    alignSelf: "center",
    padding: 26,
    borderRadius: 26,
    borderWidth: 1,
  },
  heroCompact: {
    padding: 18,
    borderRadius: 22,
  },
  heroTitle: {
    marginTop: 14,
    fontSize: 44,
    fontWeight: "900",
  },
  heroTitleCompact: {
    marginTop: 12,
    fontSize: 30,
    lineHeight: 36,
  },
  filesTitle: {
    margin: 0,
    fontSize: 27,
    fontWeight: "900",
  },
  filesTitleCompact: {
    fontSize: 21,
  },
  statCard: {
    minHeight: 92,
    width: "100%",
    marginTop: 18,
    padding: 16,
    borderRadius: 21,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  statCardCompact: {
    minHeight: 74,
    marginTop: 13,
    padding: 12,
    borderRadius: 17,
    gap: 12,
  },
  statIcon: {
    width: 58,
    height: 58,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  statIconCompact: {
    width: 46,
    height: 46,
    borderRadius: 14,
  },
  statIconText: {
    fontSize: 30,
    fontWeight: "800",
  },
  statIconTextCompact: {
    fontSize: 24,
  },
  statCopy: {
    flex: 1,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: "900",
  },
  statLabelCompact: {
    fontSize: 10,
  },
  statCount: {
    marginTop: 3,
    fontSize: 24,
    fontWeight: "900",
  },
  statCountCompact: {
    fontSize: 20,
  },
  statStatus: {
    fontSize: 14,
    fontWeight: "700",
  },
  fileListHeading: {
    width: "100%",
    marginTop: 30,
    marginBottom: 14,
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 12,
  },
  fileListHeadingCompact: {
    marginTop: 22,
    marginBottom: 10,
  },
  fileCount: {
    fontSize: 13,
  },
  fileCountCompact: {
    fontSize: 11,
  },
  empty: {
    alignSelf: "center",
    marginTop: 18,
  },
  loadingState: {
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 24,
  },
  emptyState: {
    width: "100%",
    maxWidth: 1040,
    alignSelf: "center",
    alignItems: "center",
    padding: 28,
    borderRadius: 20,
    borderWidth: 1,
  },
  emptyStateIcon: {
    color: "#72adff",
    fontSize: 42,
    fontWeight: "800",
  },
  emptyStateTitle: {
    marginTop: 8,
    fontSize: 20,
    fontWeight: "900",
  },
  secondaryAction: {
    marginTop: 18,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
  },
  secondaryActionText: {
    fontWeight: "800",
  },
  file: {
    width: "100%",
    minHeight: 118,
    marginBottom: 14,
    padding: 16,
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
  },
  fileCompact: {
    alignItems: "stretch",
    flexDirection: "column",
    gap: 11,
    minHeight: 0,
    marginBottom: 11,
    padding: 12,
    borderRadius: 17,
  },
  fileMain: {
    flex: 1,
    minWidth: 220,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  fileMainCompact: {
    minWidth: 0,
    width: "100%",
  },
  fileSummary: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  fileIconBox: {
    width: 58,
    height: 58,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },
  fileIconBoxCompact: {
    width: 48,
    height: 48,
    borderRadius: 14,
  },
  fileIconText: {
    fontSize: 13,
    fontWeight: "900",
    textAlign: "center",
    paddingHorizontal: 2,
  },
  fileInfo: {
    flex: 1,
    minWidth: 0,
  },
  fileName: {
    fontSize: 16,
    fontWeight: "900",
    flexShrink: 1,
  },
  fileNameCompact: {
    fontSize: 14,
    lineHeight: 19,
  },
  fileMeta: {
    marginTop: 5,
  },
  fileMetaCompact: {
    marginTop: 3,
    fontSize: 11,
  },
  detailsHint: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: "800",
  },
  detailsHintCompact: {
    marginTop: 5,
    fontSize: 10,
  },
  encrypted: {
    color: "#55d89a",
    fontSize: 11,
    fontWeight: "900",
    borderWidth: 1,
    borderColor: "#286b62",
    backgroundColor: "#103a38",
    borderRadius: 100,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  encryptedCompact: {
    alignSelf: "flex-start",
    marginTop: 0,
    paddingHorizontal: 8,
    paddingVertical: 4,
    fontSize: 9,
  },
  fileActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: 8,
  },
  fileActionsCompact: {
    width: "100%",
    justifyContent: "flex-start",
    gap: 7,
  },
  fileActionButton: {
    minHeight: 42,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#2f6df6",
  },
  fileActionButtonCompact: {
    flexGrow: 1,
    flexBasis: "47%",
    minWidth: 0,
    minHeight: 38,
    paddingHorizontal: 7,
    paddingVertical: 7,
    borderRadius: 10,
  },
  fileActionText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "800",
    textAlign: "center",
  },
  fileActionTextCompact: {
    fontSize: 11,
    lineHeight: 14,
  },
  fileActionDisabled: {
    opacity: 0.65,
  },
  modalBackdrop: {
    flex: 1,
    padding: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  dashboardBlurTarget: {
    flex: 1,
  },
  dashboardBlurOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 10,
    elevation: 10,
  },
  modalBackdropNarrow: {
    padding: 10,
  },
  permissionsModal: {
    width: "100%",
    maxWidth: 960,
    maxHeight: "92%",
    padding: 26,
    borderWidth: 1,
    borderRadius: 28,
  },
  permissionsModalNarrow: {
    maxHeight: "96%",
    padding: 16,
    borderRadius: 22,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 18,
  },
  modalTitleGroup: {
    flex: 1,
  },
  modalEyebrow: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 1,
  },
  modalTitle: {
    marginTop: 4,
    fontSize: 22,
    fontWeight: "900",
    letterSpacing: -0.5,
  },
  modalSubtitle: {
    marginTop: 5,
    fontSize: 14,
    lineHeight: 20,
  },
  modalClose: {
    minHeight: 42,
    paddingHorizontal: 13,
    borderRadius: 11,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  modalCloseLabel: {
    fontSize: 14,
    fontWeight: "800",
  },
  modalCloseText: {
    marginTop: -2,
    fontSize: 28,
    lineHeight: 32,
  },
  modalFileName: {
    marginTop: 7,
    fontSize: 13,
  },
  permissionsScroll: {
    flexShrink: 1,
    marginTop: 12,
  },
  permissionsScrollContent: {
    paddingBottom: 8,
  },
  permissionsBody: {
    flexShrink: 1,
  },
  permissionsBodyContent: {
    paddingBottom: 4,
    gap: 18,
  },
  shareFileSummary: {
    minHeight: 76,
    padding: 14,
    borderWidth: 1,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  shareFileBadge: {
    width: 52,
    height: 52,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1d3d7d",
  },
  shareFileBadgeText: {
    color: "#7cb5ff",
    fontSize: 23,
    fontWeight: "800",
  },
  shareFileInfo: {
    flex: 1,
    minWidth: 0,
  },
  shareFileName: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "900",
  },
  shareFileMeta: {
    marginTop: 4,
    fontSize: 12,
  },
  shareGrid: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 18,
  },
  shareGridNarrow: {
    flexDirection: "column",
    gap: 14,
  },
  sharePanelNarrow: {
    flex: 0,
    width: "100%",
    minWidth: 0,
  },
  shareEditor: {
    flex: 1.15,
    minWidth: 0,
    padding: 18,
    borderWidth: 1,
    borderRadius: 18,
  },
  permissionListPanel: {
    flex: 0.85,
    minWidth: 220,
    padding: 18,
    borderWidth: 1,
    borderRadius: 18,
  },
  shareSectionTitle: {
    fontSize: 19,
    fontWeight: "900",
  },
  shareSectionHint: {
    marginTop: 6,
    fontSize: 13,
    lineHeight: 19,
  },
  shareLabel: {
    marginTop: 16,
    marginBottom: 7,
    fontSize: 13,
    fontWeight: "700",
  },
  shareInput: {
    minHeight: 48,
    paddingHorizontal: 13,
    borderRadius: 11,
    fontSize: 15,
  },
  permissionOptions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 16,
    marginTop: 16,
  },
  permissionCheckbox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 30,
  },
  permissionCheckboxBox: {
    width: 20,
    height: 20,
    borderWidth: 1.5,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionCheckboxMark: {
    color: "#ffffff",
    fontSize: 14,
    lineHeight: 17,
    fontWeight: "900",
  },
  permissionCheckboxLabel: {
    fontSize: 13,
    fontWeight: "700",
  },
  userSearchHint: {
    marginTop: 8,
    fontSize: 12,
  },
  userSearchResults: {
    marginTop: 5,
    borderWidth: 1,
    borderRadius: 11,
    overflow: "hidden",
  },
  userSearchResult: {
    minHeight: 42,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  userSearchResultText: {
    flex: 1,
    fontSize: 13,
  },
  userSearchSelect: {
    fontSize: 12,
    fontWeight: "800",
  },
  expirationLabel: {
    marginTop: 16,
  },
  expirationHint: {
    marginTop: 7,
    fontSize: 12,
    lineHeight: 18,
  },
  shareSubmit: {
    minHeight: 46,
    marginTop: 14,
    paddingHorizontal: 16,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  shareFeedback: {
    marginTop: 12,
    padding: 11,
    borderWidth: 1,
    borderRadius: 11,
    fontSize: 13,
    fontWeight: "600",
    lineHeight: 19,
  },
  permissionSwitchRow: {
    minHeight: 62,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  permissionSwitchCopy: {
    flex: 1,
  },
  permissionSwitchTitle: {
    fontSize: 14,
    fontWeight: "800",
  },
  permissionSwitchHint: {
    marginTop: 3,
    fontSize: 12,
  },
  permissionSubmit: {
    marginTop: 14,
  },
  permissionListHeader: {
    marginBottom: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  permissionListTitle: {
    fontSize: 17,
    fontWeight: "900",
  },
  permissionCount: {
    minWidth: 28,
    height: 28,
    paddingHorizontal: 7,
    borderRadius: 99,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#1d3d7d",
  },
  permissionCountText: {
    color: "#94bfff",
    fontSize: 12,
    fontWeight: "900",
  },
  permissionEmptyState: {
    minHeight: 180,
    padding: 20,
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionEmptyIcon: {
    width: 44,
    height: 44,
    marginBottom: 10,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#193568",
  },
  permissionEmptyIconText: {
    color: "#78adff",
    fontSize: 24,
    fontWeight: "800",
  },
  permissionEmptyTitle: {
    fontSize: 14,
    fontWeight: "800",
    textAlign: "center",
  },
  permissionEmptyText: {
    marginTop: 6,
    fontSize: 12,
    lineHeight: 18,
    textAlign: "center",
  },
  permissionItem: {
    minHeight: 68,
    marginTop: 9,
    padding: 13,
    borderWidth: 1,
    borderRadius: 15,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  permissionItemNarrow: {
    flexDirection: "column",
    alignItems: "stretch",
  },
  permissionItemInfo: {
    flex: 1,
    minWidth: 0,
  },
  permissionEmail: {
    fontSize: 14,
    fontWeight: "800",
    overflow: "hidden",
  },
  permissionAccess: {
    marginTop: 4,
    fontSize: 12,
  },
  permissionActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 7,
  },
  permissionActionButton: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionActionText: {
    fontSize: 12,
    fontWeight: "700",
  },
  permissionRevokeButton: {
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: "#9f2940",
  },
  permissionRevokeText: {
    color: "#ffffff",
    fontSize: 12,
    fontWeight: "800",
  },
  deleteModal: {
    width: "100%",
    maxWidth: 440,
    padding: 22,
    borderWidth: 1,
    borderRadius: 22,
  },
  deleteMessage: {
    marginTop: 10,
    fontSize: 14,
    lineHeight: 21,
  },
  deleteActions: {
    marginTop: 22,
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
  },
  deleteCancel: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  deleteCancelText: {
    fontWeight: "800",
  },
  deleteConfirm: {
    minWidth: 115,
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: 11,
    backgroundColor: "#d63852",
    alignItems: "center",
    justifyContent: "center",
  },
  deleteConfirmText: {
    color: "#ffffff",
    fontWeight: "900",
  },
});
