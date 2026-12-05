import { useEffect, useRef, useState } from "react";
import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import * as Sharing from "expo-sharing";
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import type { MobileFile } from "./FileDetailScreen";
import { API_URL } from "../services/api";
import { normalizeFileName } from "../services/fileNames";

type MobileFilePreviewModalProps = {
  visible: boolean;
  token: string | null;
  file: MobileFile | null;
  darkMode: boolean;
  onClose: () => void;
  onOpenDetails: () => void;
  onSessionExpired: () => void;
};

type PreviewKind = "image" | "text" | "pdf" | "other";

function getPreviewKind(file: MobileFile): PreviewKind {
  const mime = file.mime_type?.toLowerCase() ?? "";
  const extension = file.original_name.split(".").pop()?.toLowerCase() ?? "";

  if (mime.startsWith("image/") || ["png", "jpg", "jpeg", "webp"].includes(extension)) {
    return "image";
  }
  if (mime === "application/pdf" || extension === "pdf") return "pdf";
  if (mime.startsWith("text/") || ["txt", "csv", "md", "log"].includes(extension)) {
    return "text";
  }
  return "other";
}

function safePreviewName(name: string) {
  return name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").trim() || "dosya";
}

export default function MobileFilePreviewModal({
  visible,
  token,
  file,
  darkMode,
  onClose,
  onOpenDetails,
  onSessionExpired,
}: MobileFilePreviewModalProps) {
  const [previewUri, setPreviewUri] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState("");
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const previewKind = file ? getPreviewKind(file) : "other";

  const colors = darkMode
    ? {
        card: "#111a31",
        panel: "#0b142b",
        border: "#31528b",
        text: "#f6f8ff",
        muted: "#9db0d3",
        primary: "#2f6df6",
        error: "#ff9ba8",
      }
    : {
        card: "#ffffff",
        panel: "#f5f8fd",
        border: "#c6d7f5",
        text: "#14213d",
        muted: "#617596",
        primary: "#2864e9",
        error: "#b42318",
      };

  useEffect(() => {
    const currentRequestId = ++requestId.current;
    let downloadedUri: string | null = null;

    setPreviewUri(null);
    setTextPreview("");
    setError("");
    setLoading(false);

    if (!visible || !file || !token) {
      setLoading(false);
      return () => {
        requestId.current += 1;
      };
    }

    const loadPreview = async () => {
      if (!FileSystem.cacheDirectory) {
        setError("Cihazda geçici önizleme alanı bulunamadı.");
        return;
      }

      setLoading(true);
      const destination = `${FileSystem.cacheDirectory}preview-${Date.now()}-${safePreviewName(file.original_name)}`;

      try {
        const result = await FileSystem.downloadAsync(
          `${API_URL}/api/files/${file.id}/view`,
          destination,
          { headers: { Authorization: `Bearer ${token}` } }
        );

        if (currentRequestId !== requestId.current) {
          await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
          return;
        }

        if (result.status < 200 || result.status >= 300) {
          await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
          if (result.status === 401) {
            onSessionExpired();
            return;
          }
          setError(
            result.status === 403 || result.status === 404
              ? "Dosya bulunamadı veya görüntüleme izniniz yok."
              : "Dosya önizlemesi yüklenemedi. Lütfen tekrar deneyin."
          );
          return;
        }

        downloadedUri = result.uri;
        setPreviewUri(result.uri);

        if (previewKind === "text") {
          if (Number(file.size_bytes) > 1_500_000) {
            setError("Metin dosyası uygulama içinde görüntülemek için çok büyük.");
          } else {
            const content = await FileSystem.readAsStringAsync(result.uri, {
              encoding: "utf8",
            });
            if (currentRequestId === requestId.current) setTextPreview(content);
          }
        }
      } catch {
        if (currentRequestId === requestId.current) {
          setError("Dosya önizlemesi yüklenemedi. Backend bağlantısını kontrol edin.");
        }
      } finally {
        if (currentRequestId === requestId.current) setLoading(false);
      }
    };

    void loadPreview();

    return () => {
      requestId.current += 1;
      if (downloadedUri) {
        void FileSystem.deleteAsync(downloadedUri, { idempotent: true }).catch(() => {});
      }
    };
  }, [file?.id, previewKind, token, visible, onSessionExpired]);

  const openInAnotherApp = async () => {
    if (!previewUri || !file) return;
    setOpening(true);
    setError("");

    try {
      const mimeType = file.mime_type || (previewKind === "pdf" ? "application/pdf" : "application/octet-stream");

      if (Platform.OS === "android") {
        try {
          const contentUri = await FileSystem.getContentUriAsync(previewUri);
          await IntentLauncher.startActivityAsync("android.intent.action.VIEW", {
            data: contentUri,
            type: mimeType,
            flags: 1,
          });
          return;
        } catch {
          // Android cihazda görüntüleyici yoksa paylaşım menüsüne geri dön.
        }
      }

      if (!(await Sharing.isAvailableAsync())) {
        setError("Bu cihazda dosyayı açabilecek bir uygulama bulunamadı.");
        return;
      }
      await Sharing.shareAsync(previewUri, {
        mimeType,
        dialogTitle: "SecureShare — dosyayı aç",
        UTI: previewKind === "pdf" ? "com.adobe.pdf" : undefined,
      });
    } catch {
      setError("Dosya başka bir uygulamada açılamadı.");
    } finally {
      setOpening(false);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={[styles.dialog, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.header}>
            <View style={styles.titleBlock}>
              <Text style={[styles.eyebrow, { color: colors.primary }]}>GÜVENLİ GÖRÜNTÜLEME</Text>
              <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
                {file ? normalizeFileName(file.original_name) : "Dosya önizlemesi"}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeButton, { borderColor: colors.border }]}
              accessibilityRole="button"
              accessibilityLabel="Önizlemeyi kapat"
            >
              <Text style={[styles.closeText, { color: colors.text }]}>Kapat</Text>
            </TouchableOpacity>
          </View>

          <View style={[styles.previewSurface, { backgroundColor: colors.panel, borderColor: colors.border }]}>
            {loading ? (
              <View style={styles.state}>
                <ActivityIndicator color={colors.primary} size="large" />
                <Text style={[styles.stateText, { color: colors.muted }]}>Güvenli önizleme hazırlanıyor…</Text>
              </View>
            ) : error && !previewUri ? (
              <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>
            ) : previewKind === "image" && previewUri ? (
              <Image source={{ uri: previewUri }} style={styles.image} resizeMode="contain" />
            ) : previewKind === "text" && previewUri && !error ? (
              <ScrollView style={styles.textScroll} contentContainerStyle={styles.textContent}>
                <Text selectable style={[styles.previewText, { color: colors.text }]}>{textPreview}</Text>
              </ScrollView>
            ) : (
              <View style={styles.documentState}>
                <View style={[styles.documentIcon, { backgroundColor: darkMode ? "#1e3e83" : "#e1ebfb" }]}>
                  <Text style={[styles.documentIconText, { color: colors.primary }]}>
                    {previewKind === "pdf"
                      ? "PDF"
                      : file?.original_name.includes(".")
                        ? file.original_name.split(".").pop()?.toUpperCase().slice(0, 6)
                        : "DOSYA"}
                  </Text>
                </View>
                <Text style={[styles.documentTitle, { color: colors.text }]}>Dosyanız hazır</Text>
                <Text style={[styles.stateText, { color: colors.muted }]}>
                  {previewKind === "pdf"
                    ? "PDF’yi telefonunuzdaki görüntüleme uygulamasında açın."
                    : "Bu dosya türü için telefonunuzdaki uyumlu uygulamayı seçin."}
                </Text>
                {!!error && <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>}
              </View>
            )}
          </View>

          <View style={styles.footer}>
            <TouchableOpacity
              style={[styles.secondaryButton, { borderColor: colors.border }]}
              onPress={onOpenDetails}
              accessibilityRole="button"
            >
              <Text style={[styles.secondaryText, { color: colors.text }]}>Ayrıntılar</Text>
            </TouchableOpacity>
            {(previewKind === "pdf" || previewKind === "other" || (previewKind === "text" && error)) && (
              <TouchableOpacity
                style={[styles.openButton, { backgroundColor: colors.primary }, (!previewUri || opening || loading) && styles.disabled]}
                onPress={openInAnotherApp}
                disabled={!previewUri || opening || loading}
                accessibilityRole="button"
              >
                {opening ? <ActivityIndicator color="#fff" /> : <Text style={styles.openText}>{previewKind === "pdf" ? "PDF’i Aç" : "Başka uygulamada aç"}</Text>}
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    padding: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  dialog: {
    width: "100%",
    maxWidth: 760,
    maxHeight: "92%",
    padding: 18,
    borderWidth: 1,
    borderRadius: 24,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 14,
  },
  titleBlock: { flex: 1 },
  eyebrow: { fontSize: 11, fontWeight: "900", letterSpacing: 1 },
  title: { marginTop: 5, fontSize: 19, fontWeight: "900", lineHeight: 25 },
  closeButton: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: { fontSize: 14, fontWeight: "800" },
  previewSurface: {
    minHeight: 250,
    maxHeight: 560,
    borderWidth: 1,
    borderRadius: 18,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  state: { alignItems: "center", gap: 12, padding: 24 },
  stateText: { fontSize: 14, lineHeight: 21, textAlign: "center" },
  errorText: { marginTop: 12, fontSize: 14, lineHeight: 21, textAlign: "center" },
  image: { width: "100%", height: 380, minHeight: 250 },
  textScroll: { width: "100%", maxHeight: 560 },
  textContent: { padding: 16 },
  previewText: { fontSize: 14, lineHeight: 21 },
  documentState: { alignItems: "center", padding: 24 },
  documentIcon: {
    minWidth: 76,
    height: 76,
    paddingHorizontal: 12,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  documentIconText: { fontSize: 17, fontWeight: "900" },
  documentTitle: { marginTop: 16, marginBottom: 6, fontSize: 18, fontWeight: "900" },
  footer: { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 14 },
  secondaryButton: {
    minHeight: 46,
    paddingHorizontal: 15,
    borderWidth: 1,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryText: { fontSize: 14, fontWeight: "800" },
  openButton: {
    minHeight: 46,
    paddingHorizontal: 17,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  openText: { color: "#fff", fontSize: 14, fontWeight: "900" },
  disabled: { opacity: 0.55 },
});
