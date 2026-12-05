import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from "react-native";
import { ApiError } from "../services/api";
import { getFileAuditHistory, type AuditLog } from "../services/fileDetails";
import { normalizeFileName } from "../services/fileNames";
import type { MobileFile } from "./FileDetailScreen";

type FileHistoryModalProps = {
  visible: boolean;
  token: string | null;
  file: MobileFile | null;
  darkMode: boolean;
  onClose: () => void;
  onSessionExpired: () => void;
};

function formatDate(value?: string) {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("tr-TR");
}

function actorName(entry: AuditLog) {
  return entry.actor_email || entry.actor_user_id || "Bilinmiyor";
}

export default function FileHistoryModal({
  visible,
  token,
  file,
  darkMode,
  onClose,
  onSessionExpired,
}: FileHistoryModalProps) {
  const { width } = useWindowDimensions();
  const isNarrow = width < 600;
  const [history, setHistory] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});

  const colors = darkMode
    ? {
        card: "#111a31",
        input: "#0d1730",
        border: "#35558d",
        text: "#f8fafc",
        muted: "#9db2d3",
        accent: "#58c9ff",
        error: "#ff9ba8",
        errorBg: "#261b2b",
      }
    : {
        card: "#ffffff",
        input: "#f7faff",
        border: "#c6d7f5",
        text: "#14213d",
        muted: "#617596",
        accent: "#2864e9",
        error: "#b42318",
        errorBg: "#fff1f2",
      };

  useEffect(() => {
    if (!visible || !file || !token) return;

    let active = true;
    setLoading(true);
    setError("");
    setHistory([]);
    setOpenSections({});

    getFileAuditHistory(token, file.id)
      .then((response) => {
        if (active) setHistory(Array.isArray(response.history) ? response.history : []);
      })
      .catch((loadError) => {
        if (!active) return;
        if (loadError instanceof ApiError && loadError.status === 401) {
          onSessionExpired();
          return;
        }
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Dosya bulunamadı veya geçmişi görüntüleme yetkiniz yok."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [file?.id, onSessionExpired, token, visible]);

  function toggleSection(key: string) {
    setOpenSections((current) => ({ ...current, [key]: !current[key] }));
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={[styles.backdrop, isNarrow && styles.backdropNarrow]}>
        <View
          style={[
            styles.modal,
            isNarrow && styles.modalNarrow,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <View style={styles.header}>
            <View style={styles.headingCopy}>
              <Text style={[styles.eyebrow, { color: colors.accent }]}>SECURESHARE AUDIT LOG</Text>
              <Text style={[styles.title, { color: colors.text }]}>İşlem Geçmişi</Text>
              <Text style={[styles.fileName, { color: colors.muted }]} numberOfLines={2}>
                {file ? normalizeFileName(file.original_name) : ""}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeButton}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="İşlem geçmişini kapat"
            >
              <Text style={styles.closeText}>Kapat</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
            {loading ? (
              <View style={[styles.messagePanel, { borderColor: colors.border }]}>
                <ActivityIndicator color={colors.accent} />
                <Text style={[styles.messageText, { color: colors.muted }]}>İşlem geçmişi yükleniyor...</Text>
              </View>
            ) : error ? (
              <View style={[styles.errorPanel, { backgroundColor: colors.errorBg, borderColor: darkMode ? "#693346" : "#fecdd3" }]}>
                <Text style={[styles.errorText, { color: colors.error }]}>{error}</Text>
              </View>
            ) : history.length === 0 ? (
              <View style={[styles.messagePanel, { borderColor: colors.border }]}>
                <Text style={[styles.messageText, { color: colors.muted }]}>Bu dosyaya ait işlem kaydı bulunamadı.</Text>
              </View>
            ) : (
              history.map((entry) => {
                const detailsKey = `${entry.id}-details`;
                const hashKey = `${entry.id}-hash`;
                return (
                  <View key={String(entry.id)} style={[styles.entry, { backgroundColor: colors.input, borderColor: colors.border }]}>
                    <View style={styles.entryHeading}>
                      <Text style={[styles.entryAction, { color: colors.accent }]}>{entry.action}</Text>
                      <Text style={styles.entryResult}>{entry.result}</Text>
                    </View>
                    <Text style={[styles.entryMeta, { color: colors.muted }]}>İşlemi yapan: {actorName(entry)}</Text>
                    <Text style={[styles.entryMeta, { color: colors.muted }]}>Tarih: {formatDate(entry.created_at)}</Text>

                    <TouchableOpacity style={[styles.disclosure, { borderTopColor: colors.border }]} onPress={() => toggleSection(detailsKey)}>
                      <Text style={[styles.disclosureText, { color: colors.accent }]}>
                        {openSections[detailsKey] ? "−" : "+"} İşlem ayrıntıları
                      </Text>
                    </TouchableOpacity>
                    {openSections[detailsKey] && (
                      <Text selectable style={[styles.codeBlock, { backgroundColor: darkMode ? "#080f20" : "#edf3fc", color: colors.muted }]}>
                        {entry.details ? JSON.stringify(entry.details, null, 2) : "Ayrıntı bulunmuyor."}
                      </Text>
                    )}

                    <TouchableOpacity style={[styles.disclosure, { borderTopColor: colors.border }]} onPress={() => toggleSection(hashKey)}>
                      <Text style={[styles.disclosureText, { color: colors.accent }]}>
                        {openSections[hashKey] ? "−" : "+"} Hash zinciri bilgileri
                      </Text>
                    </TouchableOpacity>
                    {openSections[hashKey] && (
                      <View style={styles.hashBlock}>
                        <Text style={[styles.hashLabel, { color: colors.muted }]}>Önceki hash</Text>
                        <Text selectable style={[styles.hashValue, { backgroundColor: darkMode ? "#080f20" : "#edf3fc", color: colors.muted }]}>{entry.previous_hash || "-"}</Text>
                        <Text style={[styles.hashLabel, { color: colors.muted }]}>İşlem hash'i</Text>
                        <Text selectable style={[styles.hashValue, { backgroundColor: darkMode ? "#080f20" : "#edf3fc", color: colors.muted }]}>{entry.entry_hash || "-"}</Text>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    padding: 24,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "transparent",
  },
  backdropNarrow: {
    padding: 12,
  },
  modal: {
    width: "100%",
    maxWidth: 760,
    maxHeight: "85%",
    padding: 25,
    borderWidth: 1,
    borderRadius: 22,
  },
  modalNarrow: {
    maxHeight: "92%",
    padding: 18,
    borderRadius: 22,
  },
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 14,
    marginBottom: 24,
  },
  headingCopy: {
    flex: 1,
    minWidth: 0,
  },
  eyebrow: {
    fontSize: 11,
    fontWeight: "900",
    letterSpacing: 0.8,
  },
  title: {
    marginTop: 7,
    fontSize: 28,
    fontWeight: "900",
  },
  fileName: {
    marginTop: 7,
    fontSize: 16,
    lineHeight: 22,
  },
  closeButton: {
    minHeight: 42,
    paddingHorizontal: 15,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#294575",
  },
  closeText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "800",
  },
  body: {
    flexShrink: 1,
  },
  bodyContent: {
    paddingBottom: 2,
    gap: 12,
  },
  messagePanel: {
    minHeight: 62,
    padding: 16,
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  messageText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 21,
  },
  errorPanel: {
    minHeight: 62,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderWidth: 1,
    borderRadius: 12,
    justifyContent: "center",
  },
  errorText: {
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 21,
  },
  entry: {
    padding: 16,
    borderWidth: 1,
    borderRadius: 14,
  },
  entryHeading: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
    marginBottom: 8,
  },
  entryAction: {
    flex: 1,
    fontSize: 14,
    fontWeight: "800",
  },
  entryResult: {
    color: "#86efac",
    fontSize: 12,
    fontWeight: "800",
  },
  entryMeta: {
    marginTop: 5,
    fontSize: 12,
    lineHeight: 18,
  },
  disclosure: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  disclosureText: {
    fontSize: 13,
    fontWeight: "700",
  },
  codeBlock: {
    marginTop: 9,
    padding: 11,
    borderRadius: 8,
    fontFamily: "monospace",
    fontSize: 11,
    lineHeight: 17,
  },
  hashBlock: {
    marginTop: 4,
  },
  hashLabel: {
    marginTop: 8,
    marginBottom: 5,
    fontSize: 11,
    fontWeight: "700",
  },
  hashValue: {
    padding: 9,
    borderRadius: 7,
    fontFamily: "monospace",
    fontSize: 10,
    lineHeight: 15,
  },
});
