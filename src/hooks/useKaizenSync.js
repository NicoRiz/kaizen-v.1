import { nativeFcm } from "../lib/androidReminders.js";
import { revokePhone } from "../lib/nativeRegistration.js";
import { disconnectPush } from "../lib/devicePush.js";
import { getBrowserStorage, storageOwner } from "../utils/accountStorage.js";
import { pullRecords, writeRecord } from "../lib/recordTransport.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { COLLECTIONS, MIGRATION_VERSION } from "../lib/kaizenData.js";
import { persistNextActionChange } from '../lib/nextActions.js';
import {
  readCachedSupabaseSession,
  supabase,
  supabaseConfig,
} from "../lib/supabaseClient.js";
import {
  applyChangedRecords,
  analyzeDuplicateRecords,
  countDataItems,
  countRecords,
  createDeviceSnapshot,
  createLegacyBackup,
  countDataCollections,
  dataFromRecords,
  deserializeRecordFromSupabase,
  diffDataRecords,
  fingerprintRecords,
  flushQueuedOperations,
  getBestLocalRecoveryData,
  getOrCreateDeviceId,
  mergeBootstrapRecords,
  mergeQueuedOperations,
  mergeQueuedRecords,
  normalizeLegacyData,
  normalizeSyncQueue,
  readLegacyData,
  readUnassignedBackup,
  recordsFromBackup,
  readDeviceSnapshots,
  readLatestLegacyBackup,
  readLatestDeviceSnapshot,
  readLatestPreImportDeviceSnapshot,
  readSyncCache,
  readSyncMeta,
  readSyncQueue,
  reconcileSyncRecords,
  recordsFromData,
  serializeRecordForSupabase,
  summarizeDeviceSnapshots,
  writeSyncMeta,
  writeSyncQueue,
} from "../lib/syncCore.js";

const STATUS = {
  checking: "checking",
  unauthenticated: "unauthenticated",
  synced: "synced",
  syncing: "syncing",
  offline: "offline",
  error: "error",
  localOnly: "localOnly",
};

function summarizePreImportSnapshot(snapshot) {
  if (!snapshot) {
    return null;
  }

  return {
    collectionCounts: snapshot.collectionCounts || countDataCollections(snapshot.data),
    createdAt: snapshot.createdAt,
    deviceId: snapshot.deviceId,
    fingerprint:
      snapshot.fingerprint ||
      fingerprintRecords(recordsFromData(normalizeLegacyData(snapshot.data).data)),
    key: snapshot.key,
    recordCount: snapshot.recordCount,
    sizeBytes: snapshot.sizeBytes,
  };
}

function readInitialLocalRecords() {
  const cachedRecords = readSyncCache().records || [];

  if (cachedRecords.length > 0) {
    return cachedRecords;
  }

  return recordsFromData(normalizeLegacyData(readLegacyData()).data);
}

export function useKaizenSync({ onReplaceData }) {
  const initialCachedSessionRef = useRef(readCachedSupabaseSession());
  const [session, setSession] = useState(() =>
    navigator.onLine ? null : initialCachedSessionRef.current,
  );
  const [authReady, setAuthReady] = useState(
    () => !supabaseConfig.isConfigured || (!navigator.onLine && Boolean(initialCachedSessionRef.current)),
  );
  const [status, setStatus] = useState(
    supabaseConfig.isConfigured
      ? navigator.onLine
        ? STATUS.checking
        : STATUS.offline
      : STATUS.localOnly,
  );
  const [message, setMessage] = useState("");
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [lastSuccessfulSyncAt, setLastSuccessfulSyncAt] = useState(
    () => readSyncMeta().lastSuccessfulSyncAt || "",
  );
  const [migrationInfo, setMigrationInfo] = useState(() => readSyncMeta());
  const [deviceContext] = useState(() => {
    const currentDeviceId = getOrCreateDeviceId();
    return {
      deviceId: currentDeviceId,
      initialSnapshotKey: "",
    };
  });
  const deviceId = deviceContext.deviceId;
  const [ignoreLocalForCloudImport, setIgnoreLocalForCloudImport] = useState(
    () => readSyncMeta().deviceSettings?.[deviceId]?.ignoreLocalForCloudImport !== false,
  );
  const [diagnostics, setDiagnostics] = useState(() => {
    const recovery = getBestLocalRecoveryData();
    const meta = readSyncMeta();
    const snapshotSummaries = summarizeDeviceSnapshots();
    const preImportSnapshot = summarizePreImportSnapshot(
      readLatestPreImportDeviceSnapshot(),
    );

    return {
      backupCount: recovery.backupCount,
      backupKey: recovery.backupKey,
      cacheCount: recovery.syncCacheCount,
      deviceId,
      deviceSettings: meta.deviceSettings?.[deviceId] || {},
      deviceMigration: meta.deviceMigrations?.[deviceId] || null,
      legacyCount: recovery.legacyCount,
      localCount: countDataItems(recovery.data),
      queueCount: normalizeSyncQueue(readSyncQueue()).length,
      preImportSnapshot,
      remoteCount: null,
      snapshotSummaries,
      snapshotCount: recovery.snapshotCount,
      snapshotKey: recovery.snapshotKey || deviceContext.initialSnapshotKey,
      source: recovery.source,
    };
  });
  const [authError, setAuthError] = useState("");
  const [hasUnassignedBackup] = useState(() =>
    Boolean(supabase && readUnassignedBackup(window.localStorage)),
  );
  const recordsRef = useRef(readInitialLocalRecords());
  const queueRef = useRef(normalizeSyncQueue(readSyncQueue()));
  const hasBootstrappedRef = useRef(false);
  const flushPromiseRef = useRef(null);
  const retryTimerRef = useRef(null);
  const retryDelayRef = useRef(500);
  useEffect(() => () => window.clearTimeout(retryTimerRef.current), []);

  const user = session?.user?.id === storageOwner ? session?.user : null;
  const canUseCloud = Boolean(supabase && user && isOnline);

  async function fetchRemoteRecords() {
    const rows = await pullRecords(supabase, user.id, assertActive);
    return rows.map(deserializeRecordFromSupabase);
  }

  function assertActive() {
    if (!user || readCachedSupabaseSession()?.user?.id !== user.id) throw new Error("Sessione cambiata");
  }

  function writeDeviceMigrationMeta(patch) {
    const { accountPatch, ...devicePatch } = patch;
    const currentMeta = readSyncMeta();
    const currentDeviceMigration = currentMeta.deviceMigrations?.[deviceId] || {};
    const nextDeviceMigration = {
      ...currentDeviceMigration,
      deviceId,
      migrationVersion: MIGRATION_VERSION,
      ...devicePatch,
    };
    const nextMeta = {
      deviceId,
      deviceMigrationId: nextDeviceMigration.deviceMigrationId,
      deviceMigrationCompletedAt: nextDeviceMigration.deviceMigrationCompletedAt || "",
      deviceMigrations: {
        ...(currentMeta.deviceMigrations || {}),
        [deviceId]: nextDeviceMigration,
      },
      ...accountPatch,
    };

    writeSyncMeta(nextMeta);
    setMigrationInfo((current) => ({
      ...current,
      ...nextMeta,
    }));
    setDiagnostics((current) => ({
      ...current,
      deviceId,
      deviceMigration: nextDeviceMigration,
    }));
    return nextDeviceMigration;
  }

  function writeDeviceSettings(patch) {
    const currentMeta = readSyncMeta();
    const nextDeviceSettings = {
      ...(currentMeta.deviceSettings?.[deviceId] || {}),
      ...patch,
    };
    const nextMeta = {
      deviceSettings: {
        ...(currentMeta.deviceSettings || {}),
        [deviceId]: nextDeviceSettings,
      },
    };

    writeSyncMeta(nextMeta);
    setMigrationInfo((current) => ({
      ...current,
      ...nextMeta,
    }));
    setDiagnostics((current) => ({
      ...current,
      deviceSettings: nextDeviceSettings,
    }));
    setIgnoreLocalForCloudImport(Boolean(nextDeviceSettings.ignoreLocalForCloudImport));
    return nextDeviceSettings;
  }

  function markDeviceMigrationCompleted(patch = {}) {
    const completedAt = patch.completedAt || new Date().toISOString();
    return writeDeviceMigrationMeta({
      ...patch,
      deviceMigrationCompletedAt: completedAt,
      lastSuccessfulSyncAt: patch.lastSuccessfulSyncAt || completedAt,
      accountPatch: {
        lastSuccessfulSyncAt: patch.lastSuccessfulSyncAt || completedAt,
        migrationVersion: MIGRATION_VERSION,
        migrationCompletedAt: readSyncMeta().migrationCompletedAt || completedAt,
      },
    });
  }

  useEffect(() => {
    async function handleOnline() {
      if (!supabase) {
        setIsOnline(true);
        return;
      }

      const { data: sessionData, error } = await supabase.auth.getSession();
      setIsOnline(true);
      setAuthReady(true);

      if (sessionData.session) {
        initialCachedSessionRef.current = sessionData.session;
        setSession(sessionData.session);
        setStatus(STATUS.syncing);
        setMessage("Connessione ripristinata. Sincronizzazione in corso...");
        return;
      }

      if (error) {
        console.error("Supabase session refresh error", error);
      }

      initialCachedSessionRef.current = null;
      setSession(null);
      setStatus(STATUS.unauthenticated);
      setMessage("Sessione scaduta. Effettua di nuovo il login.");
    }

    function handleOffline() {
      setIsOnline(false);
      const cachedSession =
        readCachedSupabaseSession() || initialCachedSessionRef.current;

      if (cachedSession) {
        initialCachedSessionRef.current = cachedSession;
        setSession(cachedSession);
        setAuthReady(true);
      }

      setStatus(STATUS.offline);
      setMessage("Offline: le modifiche vengono salvate su questo dispositivo.");
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      setStatus(STATUS.localOnly);
      setMessage("Configura Supabase per attivare la sincronizzazione.");
      return undefined;
    }

    let isMounted = true;

    supabase.auth.getSession().then(({ data: sessionData, error }) => {
      if (!isMounted) {
        return;
      }

      const cachedSession =
        readCachedSupabaseSession() || initialCachedSessionRef.current;
      const nextSession =
        sessionData.session || (!navigator.onLine ? cachedSession : null);

      if (error && !nextSession) {
        console.error("Supabase session error", error);
        setStatus(STATUS.error);
        setMessage("Sessione non recuperata. Effettua di nuovo il login.");
      }

      if (nextSession) {
        initialCachedSessionRef.current = nextSession;
      } else if (navigator.onLine) {
        initialCachedSessionRef.current = null;
      }

      setSession(nextSession);
      setAuthReady(true);
      setStatus(
        !navigator.onLine
          ? STATUS.offline
          : nextSession
            ? STATUS.syncing
            : STATUS.unauthenticated,
      );
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      const offlineSession =
        !navigator.onLine && !nextSession
          ? readCachedSupabaseSession() || initialCachedSessionRef.current
          : null;
      const effectiveSession = nextSession || offlineSession;

      if (nextSession) {
        initialCachedSessionRef.current = nextSession;
      } else if (navigator.onLine) {
        initialCachedSessionRef.current = null;
      }

      setSession(effectiveSession);
      setAuthReady(true);
      setStatus(
        !navigator.onLine
          ? STATUS.offline
          : effectiveSession
            ? STATUS.syncing
            : STATUS.unauthenticated,
      );
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const replaceFromRecords = useCallback(
    (records) => {
      const nextData = dataFromRecords(records);
      if (!persistNextActionChange(nextData, COLLECTIONS.map(c => c.name), records, queueRef.current)) {
        throw new Error("Salvataggio locale non riuscito");
      }
      recordsRef.current = records;
      onReplaceData(nextData);
    },
    [onReplaceData],
  );

  useEffect(() => getBrowserStorage()?.followChanges?.(() => {
    const records = readInitialLocalRecords();
    recordsRef.current = records;
    queueRef.current = normalizeSyncQueue(readSyncQueue());
    onReplaceData(dataFromRecords(records));
    setDiagnostics(current => ({ ...current, cacheCount: countRecords(records), queueCount: queueRef.current.length }));
  }), [onReplaceData]);

  const flushQueue = useCallback(async () => {
    if (!canUseCloud) {
      setStatus(supabase ? STATUS.unauthenticated : STATUS.localOnly);
      return false;
    }

    if (!navigator.onLine) {
      setStatus(STATUS.offline);
      return false;
    }

    if (flushPromiseRef.current) {
      return flushPromiseRef.current;
    }

    flushPromiseRef.current = (async () => {
      let shouldContinueFlush = false;
      setStatus(STATUS.syncing);

      try {
        const remoteRecords = await fetchRemoteRecords();
        const reconciliation = reconcileSyncRecords({
          queue: queueRef.current,
          remoteRecords,
        });
        queueRef.current = reconciliation.queue;
        replaceFromRecords(reconciliation.records);
        setDiagnostics((current) => ({
          ...current,
          cacheCount: countRecords(reconciliation.records),
          conflictCount:
            (current.conflictCount || 0) + reconciliation.conflicts.length,
          queueCount: queueRef.current.length,
          remoteCount: reconciliation.remoteCount,
          source: queueRef.current.length > 0 ? "remote+offline-queue" : "remote",
        }));

        while (true) {
          const result = await flushQueuedOperations({
            getQueue: () => queueRef.current,
            setQueue: (nextQueue) => {
              const queue = normalizeSyncQueue(nextQueue);
              writeSyncQueue(queue);
              queueRef.current = queue;
              setDiagnostics((current) => ({
                ...current,
                cacheCount: countRecords(recordsRef.current),
                queueCount: queueRef.current.length,
                remoteCount: countRecords(recordsRef.current),
              }));
            },
            sendBatch: async (batch) => {
              for (const item of batch) {
                assertActive();
                await writeRecord(supabase, serializeRecordForSupabase(item.record, user.id), item.expectedVersion);
                assertActive();
              }
            },
          });

          if (!result.ok) {
            throw result.error;
          }

          const timestamp = result.flushedCount > 0
            ? new Date().toISOString() : readSyncMeta().pendingSyncStateAt;
          if (!timestamp) break;
          writeSyncMeta({ pendingSyncStateAt: timestamp });
          const { error: stateError } = await supabase.from("kaizen_sync_state").upsert({
            user_id: user.id,
            migration_version: MIGRATION_VERSION,
            migration_completed_at: readSyncMeta().migrationCompletedAt || timestamp,
            last_successful_sync_at: timestamp,
          });

          if (stateError) throw stateError;
          assertActive();
          writeSyncMeta({ pendingSyncStateAt: null });
          setLastSuccessfulSyncAt(timestamp);
          markDeviceMigrationCompleted({ completedAt: timestamp, lastSuccessfulSyncAt: timestamp });
          if (normalizeSyncQueue(queueRef.current).length === 0) {
            break;
          }
        }

        const confirmedRemoteRecords = await fetchRemoteRecords();
        const confirmation = reconcileSyncRecords({
          queue: queueRef.current,
          remoteRecords: confirmedRemoteRecords,
        });
        queueRef.current = confirmation.queue;
        replaceFromRecords(confirmation.records);
        shouldContinueFlush = queueRef.current.length > 0;

        retryDelayRef.current = 500;
        setStatus(STATUS.synced);
        setMessage("");
        return true;
      } catch (error) {
        if (navigator.onLine && (queueRef.current.length || readSyncMeta().pendingSyncStateAt) && readCachedSupabaseSession()?.user?.id === user.id) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = window.setTimeout(() => flushQueue(), retryDelayRef.current);
          retryDelayRef.current = Math.min(30000, retryDelayRef.current * 2);
        }
        console.error("Kaizen sync queue error", error);
        setStatus(navigator.onLine ? STATUS.error : STATUS.offline);
        setMessage("Modifica in attesa di sincronizzazione. Riprovero' appena possibile.");
        return false;
      } finally {
        flushPromiseRef.current = null;

        if (navigator.onLine && shouldContinueFlush) {
          window.setTimeout(() => flushQueue(), 0);
        }
      }
    })();

    return flushPromiseRef.current;
  }, [canUseCloud, replaceFromRecords, user?.id]);

  const enqueueRecords = useCallback(
    (records, persistedQueue) => {
      if (records.length === 0) {
        return Promise.resolve(true);
      }

      queueRef.current = persistedQueue || mergeQueuedRecords(queueRef.current, records);
      if (!persistedQueue) writeSyncQueue(queueRef.current);
      setStatus(
        !supabaseConfig.isConfigured
          ? STATUS.localOnly
          : navigator.onLine
            ? STATUS.syncing
            : STATUS.offline,
      );
      setMessage(
        navigator.onLine
          ? "Sincronizzazione modifica..."
          : "Modifica in attesa di sincronizzazione.",
      );
      setDiagnostics((current) => ({
        ...current,
        queueCount: queueRef.current.length,
      }));
      return canUseCloud ? flushQueue() : Promise.resolve(false);
    },
    [canUseCloud, flushQueue],
  );

  useEffect(() => {
    if (!canUseCloud || !authReady || hasBootstrappedRef.current) {
      return;
    }

    let cancelled = false;

    async function bootstrap() {
      setStatus(navigator.onLine ? STATUS.syncing : STATUS.offline);

      const timestamp = new Date().toISOString();
      const snapshotKey = "";
      const rawLocal = readLegacyData();
      const recovery = getBestLocalRecoveryData({
        includeRecoverySources: false,
        rawLegacy: rawLocal,
      });
      const localCount = countDataItems(recovery.data);
      const sourceFingerprint = fingerprintRecords(recovery.records);
      const previousDeviceMigration = readSyncMeta().deviceMigrations?.[deviceId] || {};
      const backupKey = previousDeviceMigration.legacyBackupKey || "";
      const deviceMigrationId = `${deviceId}:${timestamp}`;
      const cacheRecords = readSyncCache().records || [];
      const cacheCount = countRecords(cacheRecords);

      setDiagnostics((current) => ({
        ...current,
        backupCount: recovery.backupCount,
        backupKey: recovery.backupKey || backupKey,
        cacheCount,
        deviceId,
        deviceMigration: {
          deviceId,
          deviceMigrationId,
          deviceMigrationStartedAt: timestamp,
          migrationVersion: MIGRATION_VERSION,
        },
        legacyCount: recovery.legacyCount,
        localCount,
        preImportSnapshot: summarizePreImportSnapshot(readLatestPreImportDeviceSnapshot()),
        queueCount: queueRef.current.length,
        snapshotSummaries: summarizeDeviceSnapshots(),
        snapshotCount: recovery.snapshotCount,
        snapshotKey,
        source: cacheCount > 0 ? "cache" : "empty-cache",
      }));
      writeDeviceMigrationMeta({
        deviceMigrationId,
        deviceMigrationStartedAt: timestamp,
        deviceSnapshotKey: snapshotKey,
        legacyBackupKey: backupKey,
        localImportIgnored: true,
        localRecordCount: localCount,
        recoverySource: cacheCount > 0 ? "cache" : "empty-cache",
        requiresExplicitImport: false,
        sourceAlreadyImported: Boolean(previousDeviceMigration.deviceMigrationCompletedAt),
        sourceFingerprint,
      });

      try {
        hasBootstrappedRef.current = true;
        const didSync = await flushQueue();

        if (cancelled || !didSync) {
          return;
        }

        const remoteCount = countRecords(recordsRef.current);

        const nextMeta = {
          migrationVersion: MIGRATION_VERSION,
          migrationStartedAt: new Date().toISOString(),
          lastSuccessfulSyncAt,
          legacyBackupKey: backupKey,
          deviceId,
          deviceMigrationId,
          deviceSnapshotKey: snapshotKey,
          conflictCount: 0,
          localImportIgnored: true,
          localRecordCount: localCount,
          remoteRecordCount: remoteCount,
          recoveredRecordCount: remoteCount,
          recoverySource: queueRef.current.length > 0 ? "remote+offline-queue" : "remote",
          requiresExplicitImport: false,
          sourceAlreadyImported: Boolean(previousDeviceMigration.deviceMigrationCompletedAt),
          sourceFingerprint,
          warnings: recovery.warnings,
        };
        setMigrationInfo((current) => ({ ...current, ...nextMeta }));
        writeSyncMeta(nextMeta);
        setDiagnostics((current) => ({
          ...current,
          cacheCount: remoteCount,
          localCount,
          preImportSnapshot: summarizePreImportSnapshot(readLatestPreImportDeviceSnapshot()),
          queueCount: queueRef.current.length,
          remoteCount,
          snapshotSummaries: summarizeDeviceSnapshots(),
          snapshotKey,
          source: "remote",
        }));
        writeDeviceMigrationMeta({
          conflictCount: 0,
          deviceMigrationId,
          deviceMigrationStartedAt: timestamp,
          deviceSnapshotKey: snapshotKey,
          importedRecordCount: 0,
          legacyBackupKey: backupKey,
          localImportIgnored: true,
          localRecordCount: localCount,
          remoteRecordCount: remoteCount,
          recoveredRecordCount: remoteCount,
          recoverySource: "remote",
          requiresExplicitImport: false,
          sourceAlreadyImported: Boolean(previousDeviceMigration.deviceMigrationCompletedAt),
          sourceFingerprint,
          warnings: recovery.warnings,
        });

        const completedAt = new Date().toISOString();
        markDeviceMigrationCompleted({
          completedAt,
          conflictCount: 0,
          deviceMigrationId,
          importedRecordCount: 0,
          localImportIgnored: true,
          localRecordCount: localCount,
          remoteRecordCount: remoteCount,
          recoveredRecordCount: remoteCount,
          sourceFingerprint,
        });
        setStatus(STATUS.synced);
        setMessage("");
      } catch (error) {
        console.error("Kaizen initial sync error", error);
        hasBootstrappedRef.current = true;
        setDiagnostics((current) => ({
          ...current,
          cacheCount,
          localCount,
          queueCount: queueRef.current.length,
          snapshotKey,
          source: cacheCount > 0 ? "cache-offline" : "empty-cache",
        }));
        writeDeviceMigrationMeta({
          deviceMigrationId,
          deviceMigrationStartedAt: timestamp,
          deviceSnapshotKey: snapshotKey,
          error: error.message || "Sync iniziale non riuscita",
          legacyBackupKey: backupKey,
          localImportIgnored: true,
          localRecordCount: localCount,
          recoverySource: cacheCount > 0 ? "cache-offline" : "empty-cache",
          requiresExplicitImport: false,
          sourceAlreadyImported: Boolean(previousDeviceMigration.deviceMigrationCompletedAt),
          sourceFingerprint,
        });
        setStatus(navigator.onLine ? STATUS.error : STATUS.offline);
        setMessage("Uso i dati locali. Le modifiche verranno sincronizzate appena possibile.");
      }
    }

    bootstrap();

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    canUseCloud,
    deviceId,
    lastSuccessfulSyncAt,
    flushQueue,
    replaceFromRecords,
    user?.id,
  ]);

  useEffect(() => {
    if (!canUseCloud || !hasBootstrappedRef.current || !isOnline) {
      return;
    }

    flushQueue();
  }, [canUseCloud, flushQueue, isOnline]);

  useEffect(() => {
    if (!canUseCloud || !hasBootstrappedRef.current) {
      return undefined;
    }

    const channel = supabase
      .channel(`kaizen-records-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "kaizen_records",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const row = payload.new || payload.old;

          if (!row || row.user_id !== user.id || readCachedSupabaseSession()?.user?.id !== user.id) {
            return;
          }

          const incoming = deserializeRecordFromSupabase(row);
          const hasPendingChange = normalizeSyncQueue(queueRef.current).some(
            (operation) =>
              operation.collection === incoming.collection &&
              operation.recordId === incoming.id,
          );

          if (hasPendingChange) {
            return;
          }

          if (recordsRef.current.some(r => r.id === incoming.id && r.collection === incoming.collection && r.version >= incoming.version)) return;
          const nextRecords = recordsRef.current.filter(r => r.collection !== incoming.collection || r.id !== incoming.id);
          nextRecords.push(incoming);
          replaceFromRecords(nextRecords);
        },
      )
      .subscribe((subscriptionStatus) => {
        if (subscriptionStatus === "CHANNEL_ERROR") {
          console.warn("Kaizen realtime channel error");
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [canUseCloud, replaceFromRecords, user?.id]);

  const trackDataChange = useCallback(
    (collectionNames, nextData, options = {}) => {
      const validCollectionNames = [...new Set(collectionNames)].filter((name) =>
        COLLECTIONS.some((collection) => collection.name === name),
      );

      if (validCollectionNames.length === 0) {
        return;
      }

      const changes = diffDataRecords(recordsRef.current, nextData, validCollectionNames);
      if (!changes.length) return true;
      const records = applyChangedRecords(recordsRef.current, changes);
      const queue = mergeQueuedRecords(queueRef.current, changes);
      if (!persistNextActionChange(nextData, validCollectionNames, records, queue)) {
        setStatus(STATUS.error);
        setMessage("Modifica non salvata. Verifica lo spazio disponibile e ricarica se hai usato un’altra scheda.");
        return false;
      }
      recordsRef.current = records;
      enqueueRecords(changes, queue);
      return true;
    },
    [enqueueRecords],
  );

  async function signIn(email, password, mode) {
    if (!supabase) {
      setAuthError("Configurazione Supabase mancante.");
      return false;
    }

    setAuthError("");
    const credentials = { email, password };
    const { data: authData, error } =
      mode === "signup"
        ? await supabase.auth.signUp(credentials)
        : await supabase.auth.signInWithPassword(credentials);

    if (error) {
      console.error("Supabase auth error", error);
      setAuthError(error.message || "Login non riuscito.");
      return false;
    }

    if (mode === "signup" && !authData.session) return "confirm";
    return true;
  }

  async function importLocalDataIntoAccount() {
    if (!canUseCloud) {
      setMessage("Effettua il login prima di importare i dati locali.");
      return {
        alreadyPresentCount: 0,
        conflictCount: 0,
        importedCount: 0,
        queuedCount: queueRef.current.length,
        totalCount: countRecords(recordsRef.current),
      };
    }

    if (ignoreLocalForCloudImport) {
      setMessage("Import locale disattivato per questo dispositivo.");
      return {
        alreadyPresentCount: 0,
        conflictCount: 0,
        importedCount: 0,
        queuedCount: queueRef.current.length,
        totalCount: countRecords(recordsRef.current),
      };
    }

    const timestamp = new Date().toISOString();
    const deviceMigrationId = `${deviceId}:manual:${timestamp}`;
    const snapshotKey = createDeviceSnapshot({
      deviceId,
      reason: "pre-import",
      timestamp,
    });
    const rawLocal = readLegacyData();
    const backupKey = createLegacyBackup(rawLocal, timestamp);
    const recovery = getBestLocalRecoveryData({
      includeRecoverySources: false,
      rawLegacy: rawLocal,
    });
    const localRecords = recovery.records;
    const localCount = countDataItems(recovery.data);
    const sourceFingerprint = fingerprintRecords(localRecords);

    writeDeviceMigrationMeta({
      deviceMigrationId,
      deviceMigrationStartedAt: timestamp,
      deviceSnapshotKey: snapshotKey,
      legacyBackupKey: backupKey,
      localRecordCount: localCount,
      manualImport: true,
      recoverySource: recovery.source,
      sourceFingerprint,
    });
    setStatus(navigator.onLine ? STATUS.syncing : STATUS.offline);

    const remoteRecords = await fetchRemoteRecords();
    const merged = mergeBootstrapRecords({
      localRecords,
      recoverySource: recovery.source,
      remoteRecords,
      warnings: recovery.warnings,
    });
    const mergedCount = merged.mergedCount;
    const remoteCount = merged.remoteCount;
    const alreadyPresentCount = Math.max(0, localCount - merged.remoteUpserts.length);

    const pending = mergeQueuedRecords(queueRef.current, merged.remoteUpserts);
    const complete = reconcileSyncRecords({ queue: pending, remoteRecords });
    queueRef.current = complete.queue;
    replaceFromRecords(complete.records);
    setDiagnostics((current) => ({
      ...current,
      backupKey,
      cacheCount: mergedCount,
      deviceId,
      legacyCount: recovery.legacyCount,
      localCount,
      preImportSnapshot: summarizePreImportSnapshot(readLatestPreImportDeviceSnapshot()),
      queueCount: queueRef.current.length,
      remoteCount,
      snapshotSummaries: summarizeDeviceSnapshots(),
      snapshotCount: recovery.snapshotCount,
      snapshotKey,
      source: merged.source || recovery.source,
    }));
    writeDeviceMigrationMeta({
      conflictCount: merged.conflicts.length,
      deviceMigrationId,
      deviceMigrationStartedAt: timestamp,
      deviceSnapshotKey: snapshotKey,
      importedRecordCount: merged.remoteUpserts.length,
      legacyBackupKey: backupKey,
      localRecordCount: localCount,
      manualImport: true,
      remoteRecordCount: remoteCount,
      recoveredRecordCount: mergedCount,
      recoverySource: merged.source || recovery.source,
      sourceFingerprint,
      warnings: recovery.warnings,
    });

    let flushed = true;

    if (complete.queue.length > 0) {
      flushed = await flushQueue();
    } else {
      markDeviceMigrationCompleted({
        completedAt: new Date().toISOString(),
        conflictCount: merged.conflicts.length,
        deviceMigrationId,
        importedRecordCount: 0,
        localRecordCount: localCount,
        remoteRecordCount: remoteCount,
        recoveredRecordCount: mergedCount,
        sourceFingerprint,
      });
    }

    const queuedCount = queueRef.current.length;

    if (flushed) {
      setStatus(STATUS.synced);
      setMessage("");
    }

    return {
      alreadyPresentCount,
      conflictCount: merged.conflicts.length,
      importedCount: flushed ? merged.remoteUpserts.length : 0,
      queuedCount,
      snapshotKey,
      totalCount: mergedCount,
    };
  }

  function setLocalCloudImportDisabled(disabled) {
    return writeDeviceSettings({
      ignoreLocalForCloudImport: Boolean(disabled),
      ignoreLocalForCloudImportUpdatedAt: new Date().toISOString(),
    });
  }

  async function replaceLocalDataWithAccount() {
    if (!canUseCloud) {
      setMessage("Effettua il login prima di sostituire i dati locali.");
      return {
        remoteCount: 0,
        snapshotKey: "",
      };
    }

    const timestamp = new Date().toISOString();
    const snapshotKey = createDeviceSnapshot({
      deviceId,
      reason: "pre-replace-from-account",
      timestamp,
    });
    const remoteRecords = await fetchRemoteRecords();
    const remoteCount = countRecords(remoteRecords);

    if (queueRef.current.length) throw new Error("Sincronizzare prima le modifiche pendenti");
    replaceFromRecords(remoteRecords);
    writeDeviceSettings({
      ignoreLocalForCloudImport: true,
      replacedLocalFromAccountAt: timestamp,
      replacedLocalSnapshotKey: snapshotKey,
    });
    setDiagnostics((current) => ({
      ...current,
      cacheCount: remoteCount,
      localCount: remoteCount,
      remoteCount,
      snapshotKey,
      source: "remote",
    }));
    setMessage("Dati locali sostituiti con il dataset dell'account. Import locale disattivato su questo dispositivo.");

    return {
      remoteCount,
      snapshotKey,
    };
  }

  async function analyzeAccountDuplicates() {
    if (!canUseCloud) {
      const localAnalysis = analyzeDuplicateRecords(recordsRef.current);
      setDiagnostics((current) => ({
        ...current,
        duplicateAnalysis: localAnalysis,
      }));
      return localAnalysis;
    }

    const remoteRecords = await fetchRemoteRecords();
    const analysis = analyzeDuplicateRecords(remoteRecords);

    setDiagnostics((current) => ({
      ...current,
      duplicateAnalysis: analysis,
      remoteCount: countRecords(remoteRecords),
    }));

    return analysis;
  }

  async function signOut() {
    if (!supabase) {
      return;
    }

    try {
      if (nativeFcm) await navigator.locks.request("kaizen:fcm-settings", () => revokePhone(true));
      await disconnectPush();
    } catch {
      setMessage("Revoca push in sospeso. Riprova online.");
    }
    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error("Supabase logout error", error);
      setMessage("Logout non riuscito. Riprova.");
      return;
    }

    setSession(null);
    setStatus(STATUS.unauthenticated);
  }

  function exportBackup() {
    const recovery = getBestLocalRecoveryData();
    const recoveryWithBackups = getBestLocalRecoveryData({
      includeRecoverySources: true,
    });
    const latestBackup = readLatestLegacyBackup();
    const latestDeviceSnapshot = readLatestDeviceSnapshot();
    const deviceSnapshots = readDeviceSnapshots();
    const payload = {
      exportedAt: new Date().toISOString(),
      deviceId,
      migrationVersion: MIGRATION_VERSION,
      owner: storageOwner || null,
      recovery: {
        backupCount: recovery.backupCount,
        backupKey: recovery.backupKey,
        cacheCount: recovery.syncCacheCount,
        legacyCount: recovery.legacyCount,
        snapshotCount: recovery.snapshotCount,
        snapshotKey: recovery.snapshotKey,
        source: recovery.source,
      },
      recoveryWithBackups: {
        backupCount: recoveryWithBackups.backupCount,
        backupKey: recoveryWithBackups.backupKey,
        cacheCount: recoveryWithBackups.syncCacheCount,
        legacyCount: recoveryWithBackups.legacyCount,
        snapshotCount: recoveryWithBackups.snapshotCount,
        snapshotKey: recoveryWithBackups.snapshotKey,
        source: recoveryWithBackups.source,
      },
      syncMeta: readSyncMeta(),
      syncCache: readSyncCache(),
      syncQueue: readSyncQueue(),
      latestLegacyBackup: latestBackup
        ? {
            createdAt: latestBackup.createdAt,
            key: latestBackup.key,
          }
        : null,
      latestDeviceSnapshot: latestDeviceSnapshot
        ? {
            createdAt: latestDeviceSnapshot.createdAt,
            deviceId: latestDeviceSnapshot.deviceId,
            key: latestDeviceSnapshot.key,
          }
        : null,
      deviceSnapshots,
      data: recovery.data,
      normalizedRecords: recovery.records,
      recoveryRecords: recoveryWithBackups.records,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kaizen-backup-${payload.exportedAt.slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function exportLatestPreImportSnapshot() {
    const snapshot = readLatestPreImportDeviceSnapshot();

    if (!snapshot) {
      setMessage("Nessuno snapshot pre-import disponibile su questo dispositivo.");
      return {
        exported: false,
      };
    }

    const payload = {
      collectionCounts: snapshot.collectionCounts || countDataCollections(snapshot.data),
      createdAt: snapshot.createdAt,
      data: snapshot.data,
      deviceId: snapshot.deviceId,
      exportedAt: new Date().toISOString(),
      fingerprint:
        snapshot.fingerprint ||
        fingerprintRecords(recordsFromData(normalizeLegacyData(snapshot.data).data)),
      key: snapshot.key,
      migrationVersion: MIGRATION_VERSION,
      reason: snapshot.reason,
      recordCount: snapshot.recordCount,
      sizeBytes: snapshot.sizeBytes,
      type: "kaizen-pre-import-device-snapshot",
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `kaizen-pre-import-snapshot-${payload.createdAt.slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setMessage("Snapshot pre-import esportato. Nessun dato remoto e' stato modificato.");

    return {
      exported: true,
      snapshotKey: snapshot.key,
    };
  }

  function exportUnassignedBackup() {
    const backup = readUnassignedBackup(window.localStorage);
    if (!backup) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json",
    }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "kaizen-backup-legacy.json";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function importBackup(file) {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Formato di backup sconosciuto");
    }
    if (!parsed || typeof parsed !== "object") throw new Error("Formato di backup sconosciuto");
    if (parsed.owner && parsed.owner !== storageOwner) throw new Error("Backup di un altro account");
    const { records: backupRecords, warnings } = recordsFromBackup(parsed);
    if (supabase) {
      assertActive();
      if (!parsed.owner && !window.confirm(
        `Questo file non ha un proprietario registrato. Confermi che i dati appartengono a ${user.email || user.id}?`,
      )) throw new Error("Import legacy annullato");
    }
    if (backupRecords.some(r => !r?.id || !COLLECTIONS.some(c => c.name === r.collection))) {
      throw new Error("Record di backup non valido");
    }
    const imported = mergeQueuedRecords([], backupRecords).map(op => ({ ...op, expectedVersion: 0 }));
    const merged = reconcileSyncRecords({ remoteRecords: recordsRef.current, queue: imported });
    const nextQueue = mergeQueuedOperations(queueRef.current, merged.queue);
    const nextData = dataFromRecords(merged.records);
    if (!persistNextActionChange(nextData, COLLECTIONS.map(c => c.name), merged.records, nextQueue)) {
      throw new Error("Ripristino locale non riuscito");
    }
    queueRef.current = nextQueue;
    recordsRef.current = merged.records;
    onReplaceData(nextData);
    await enqueueRecords(merged.remoteUpserts, nextQueue);
    return {
      conflictCount: merged.conflicts.length,
      importedCount: backupRecords.length,
      warnings,
    };
  }

  async function uploadArchiveAttachments(archiveItemId, files) {
    if (!canUseCloud) {
      throw new Error("Accedi a Kaizen per sincronizzare gli allegati.");
    }

    const uploaded = [];
    try {
      for (const file of files) {
        assertActive();
        const attachmentId = crypto.randomUUID();
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-");
        const path = `${user.id}/${archiveItemId}/${attachmentId}-${safeName}`;
        const { error } = await supabase.storage
          .from("archive-attachments")
          .upload(path, file, { contentType: file.type || "application/octet-stream" });

        if (error) throw error;
        uploaded.push({
          id: attachmentId,
          name: file.name,
          path,
          size: file.size,
          type: file.type || "application/octet-stream",
          uploadedAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      if (uploaded.length > 0) {
        await supabase.storage
          .from("archive-attachments")
          .remove(uploaded.map((attachment) => attachment.path));
      }
      throw error;
    }
    assertActive();
    return uploaded;
  }

  function assertAttachmentOwner(path) {
    assertActive();
    if (path?.split("/")[0] !== user.id) throw new Error("Allegato di un altro account");
  }

  async function downloadArchiveAttachment(attachment) {
    if (!canUseCloud) throw new Error("Accedi a Kaizen per aprire l'allegato.");
    assertAttachmentOwner(attachment.path);
    const { data: blob, error } = await supabase.storage
      .from("archive-attachments")
      .download(attachment.path);
    if (error) throw error;
    assertActive();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = attachment.name;
    link.click();
    URL.revokeObjectURL(url);
  }

  async function deleteArchiveAttachments(attachments = []) {
    if (!canUseCloud || attachments.length === 0) return;
    attachments.forEach(attachment => assertAttachmentOwner(attachment.path));
    const { error } = await supabase.storage
      .from("archive-attachments")
      .remove(attachments.map((attachment) => attachment.path));
    if (error) throw error;
  }

  const sync = useMemo(
    () => ({
      authError,
      authReady,
      analyzeAccountDuplicates,
      canUseCloud,
      config: supabaseConfig,
      exportBackup,
      exportUnassignedBackup: hasUnassignedBackup ? exportUnassignedBackup : null,
      exportLatestPreImportSnapshot,
      ignoreLocalForCloudImport,
      importBackup,
      importLocalDataIntoAccount,
      isAuthenticated: Boolean(user),
      isOnline,
      lastSuccessfulSyncAt,
      message,
      migrationInfo,
      diagnostics,
      deleteArchiveAttachments,
      downloadArchiveAttachment,
      pendingCount: queueRef.current.length,
      replaceLocalDataWithAccount,
      setLocalCloudImportDisabled,
      signIn,
      signOut,
      status,
      trackDataChange,
      uploadArchiveAttachments,
      user,
    }),
    [
      authError,
      authReady,
      canUseCloud,
      deviceId,
      ignoreLocalForCloudImport,
      isOnline,
      lastSuccessfulSyncAt,
      message,
      migrationInfo,
      diagnostics,
      status,
      trackDataChange,
      user,
    ],
  );

  return sync;
}
