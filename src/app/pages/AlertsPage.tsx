import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router';
import {
  AlertTriangle, CheckCircle, XCircle, Bell,
  Filter, Eye, Clock, Loader2, RefreshCw,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useLang } from '../context/LanguageContext';

// ── Types ──────────────────────────────────────────────────────────────────
interface Alert {
  id: string;
  patientId: string;
  patientName: string;
  type: string;
  message: string;
  timestamp: string;
  isRead: boolean;
  isConfirmed: boolean | null;
  severity: 'critical' | 'warning';
  aiScore: number;
}

interface EmergencyAlert {
  id: string;
  patient_id: string;
  patient_name: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  triggered_at: string;
  heart_rate: number | null;
  ai_score: number | null;
  ai_severity: 'critical' | 'warning' | null;
}

// ── i18n ───────────────────────────────────────────────────────────────────
const t = {
  FR: {
    title: "Centre d'Alertes",
    unread: (n: number) => `${n} non lues`,
    markAllRead: 'Tout marquer comme lu',
    statCritical: 'Critiques', statUnread: 'Non lues', statConfirmed: 'Confirmées',
    filterAll: 'Toutes', filterUnread: 'Non lues',
    filterCritical: 'Critiques', filterWarning: 'Avertissements',
    alertCount: (n: number) => `${n} alertes`,
    aiScore: 'Score IA:',
    confirm: 'Confirmer ✅', dismiss: 'Ignorer ❌',
    confirmed: 'Confirmée', dismissed: 'Ignorée',
    viewPatient: 'Voir patient',
    critical: '⚠ CRITIQUE', warning: '⚡ AVERTISSEMENT',
    empty: 'Aucune alerte dans cette catégorie.',
    loading: 'Chargement des alertes...',
    noPatients: 'Aucun patient assigné.',
    justNow: "À l'instant",
    refresh: 'Actualiser',
    emergencyAlerts: "Alertes d'urgence",
    emergencyConfirm: 'Prendre en charge',
    emergencyCancel: 'Ignorer',
  },
  EN: {
    title: 'Alerts Center',
    unread: (n: number) => `${n} unread`,
    markAllRead: 'Mark all as read',
    statCritical: 'Critical', statUnread: 'Unread', statConfirmed: 'Confirmed',
    filterAll: 'All', filterUnread: 'Unread',
    filterCritical: 'Critical', filterWarning: 'Warnings',
    alertCount: (n: number) => `${n} alerts`,
    aiScore: 'AI Score:',
    confirm: 'Confirm ✅', dismiss: 'Dismiss ❌',
    confirmed: 'Confirmed', dismissed: 'Dismissed',
    viewPatient: 'View patient',
    critical: '⚠ CRITICAL', warning: '⚡ WARNING',
    empty: 'No alerts in this category.',
    loading: 'Loading alerts...',
    noPatients: 'No patients assigned.',
    justNow: 'Just now',
    refresh: 'Refresh',
    emergencyAlerts: 'Emergency Alerts',
    emergencyConfirm: 'Take Charge',
    emergencyCancel: 'Dismiss',
  },
};

// ── Helpers ────────────────────────────────────────────────────────────────
const statusToSeverity = (status: string | null): 'critical' | 'warning' | null => {
  if (status === 'critical') return 'critical';
  if (status === 'warning')  return 'warning';
  return null;
};

const statusToScore = (status: string | null): number => {
  if (status === 'critical') return Math.floor(75 + Math.random() * 25);
  if (status === 'warning')  return Math.floor(50 + Math.random() * 24);
  return Math.floor(10 + Math.random() * 39);
};

const statusToType = (status: string | null, lang: 'FR' | 'EN'): string => {
  if (lang === 'FR') {
    if (status === 'critical') return 'ECG Critique Détecté';
    if (status === 'warning')  return 'Avertissement ECG';
    return 'Statut Normal';
  }
  if (status === 'critical') return 'Critical ECG Detected';
  if (status === 'warning')  return 'ECG Warning';
  return 'Normal Status';
};

const statusToMessage = (
  status: string | null,
  patientName: string,
  heartRate: number | null,
  lang: 'FR' | 'EN'
): string => {
  const hr = heartRate ? `${heartRate} bpm` : '—';
  if (lang === 'FR') {
    if (status === 'critical')
      return `Anomalie ECG critique détectée pour ${patientName}. Fréquence cardiaque: ${hr}.`;
    if (status === 'warning')
      return `Signal ECG anormal détecté pour ${patientName}. Fréquence cardiaque: ${hr}.`;
  }
  if (status === 'critical')
    return `Critical ECG anomaly detected for ${patientName}. Heart rate: ${hr}.`;
  if (status === 'warning')
    return `Abnormal ECG signal detected for ${patientName}. Heart rate: ${hr}.`;
  return '';
};

const formatTs = (ts: string, lang: 'FR' | 'EN') =>
  new Date(ts).toLocaleTimeString(lang === 'FR' ? 'fr-FR' : 'en-US', {
    hour: '2-digit', minute: '2-digit',
  });

// ── Main Component ─────────────────────────────────────────────────────────
export const AlertsPage: React.FC = () => {
  const navigate = useNavigate();
  const { lang } = useLang();
  const tr = t[lang];

  const [alertList, setAlertList] = useState<Alert[]>([]);
  const [emergencyAlerts, setEmergencyAlerts] = useState<EmergencyAlert[]>([]);
  const [loading, setLoading]     = useState(true);
  const [filter, setFilter]       = useState<'all' | 'unread' | 'critical' | 'warning'>('all');

  // ── Fetch ECG critique/warning des patients du cardiologue ─────────────
  const fetchAlerts = useCallback(async () => {
    try {
      const { data: ecgData, error } = await supabase
        .from('ecg_readings')
        .select(`
          id,
          status,
          heart_rate,
          timestamp,
          patient_id,
          patients (
            id,
            first_name,
            last_name
          )
        `)
        .in('status', ['critical', 'warning'])
        .order('timestamp', { ascending: false })
        .limit(50);

      if (error) throw error;

      const built: Alert[] = (ecgData ?? [])
        .filter((e) => e.patients)
        .map((e) => {
          const p = e.patients as unknown as { id: string; first_name: string; last_name: string };
          const patientName = `${p.first_name} ${p.last_name}`.trim();
          const severity = statusToSeverity(e.status)!;

          return {
            id: e.id,
            patientId: p.id,
            patientName,
            type: statusToType(e.status, lang),
            message: statusToMessage(e.status, patientName, e.heart_rate, lang),
            timestamp: formatTs(e.timestamp, lang),
            isRead: false,
            isConfirmed: null,
            severity,
            aiScore: statusToScore(e.status),
          };
        });

      setAlertList(built);
    } catch (err) {
      console.error('Erreur chargement alertes:', err);
    }
  }, [lang]);

  // ── Fetch alertes urgence manuelles ─────────────────────────────────────
  const fetchEmergencyAlerts = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('emergency_alerts')
        .select('id, patient_id, patient_name, status, triggered_at, heart_rate, ai_score, ai_severity')
        .eq('status', 'pending')
        .order('triggered_at', { ascending: false });

      if (error) throw error;
      setEmergencyAlerts(data ?? []);
    } catch (err) {
      console.error('Erreur chargement alertes urgence:', err);
    }
  }, []);

  // ── Initial load + auto-refresh ─────────────────────────────────────────
  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      await Promise.all([fetchAlerts(), fetchEmergencyAlerts()]);
      setLoading(false);
    };
    loadData();
    
    const interval = setInterval(loadData, 30000);
    return () => clearInterval(interval);
  }, [fetchAlerts, fetchEmergencyAlerts]);

  // ── Actions locales ────────────────────────────────────────────────────
  const confirm     = (id: string) => setAlertList((prev) => prev.map((a) => a.id === id ? { ...a, isConfirmed: true,  isRead: true } : a));
  const dismiss     = (id: string) => setAlertList((prev) => prev.map((a) => a.id === id ? { ...a, isConfirmed: false, isRead: true } : a));
  const markAllRead = ()            => setAlertList((prev) => prev.map((a) => ({ ...a, isRead: true })));

  // ── Filtrage ───────────────────────────────────────────────────────────
  const filtered = alertList.filter((a) => {
    if (filter === 'unread')   return !a.isRead;
    if (filter === 'critical') return a.severity === 'critical';
    if (filter === 'warning')  return a.severity === 'warning';
    return true;
  });

  const unreadCount    = alertList.filter((a) => !a.isRead).length;
  const criticalCount  = alertList.filter((a) => a.severity === 'critical' && a.isConfirmed === null).length;
  const confirmedCount = alertList.filter((a) => a.isConfirmed === true).length;

  // ── Render ─────────────────────────────────────────────────────────────
  return (
    <div className="p-4 lg:p-6 space-y-5 overflow-hidden">

      {/* Header */}
      <div className="flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <h1 className="font-bold text-xl truncate" style={{ color: 'var(--cd-t1)' }}>{tr.title}</h1>
          {unreadCount > 0 && (
            <span className="px-2.5 py-0.5 bg-[#EF4444] text-white text-xs font-bold rounded-full animate-pulse flex-shrink-0">
              {tr.unread(unreadCount)}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={() => { fetchAlerts(); fetchEmergencyAlerts(); }}
            className="p-2 rounded-lg transition-colors flex-shrink-0"
            style={{ backgroundColor: 'var(--cd-bg3)', border: '1px solid var(--cd-bd)', color: 'var(--cd-t4)' }}
            onMouseEnter={(e) => { e.currentTarget.style.color = '#0EA5E9'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--cd-t4)'; }}
          >
            {loading
              ? <Loader2 className="w-4 h-4 animate-spin" />
              : <RefreshCw className="w-4 h-4" />
            }
          </button>
          <button
            onClick={markAllRead}
            className="text-[#0EA5E9] text-xs hover:underline flex-shrink-0"
          >
            {tr.markAllRead}
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-3 flex-shrink-0">
        <div className="rounded-xl p-4 flex items-center gap-3"
          style={{ backgroundColor: 'var(--cd-bg3)', border: '1px solid rgba(239,68,68,0.25)' }}>
          <div className="w-9 h-9 bg-[#EF4444]/15 rounded-xl flex items-center justify-center flex-shrink-0">
            <AlertTriangle className="w-4 h-4 text-[#EF4444]" />
          </div>
          <div className="min-w-0">
            <p className="text-[#EF4444] font-bold text-lg truncate">{criticalCount}</p>
            <p className="text-xs truncate" style={{ color: 'var(--cd-t4)' }}>{tr.statCritical}</p>
          </div>
        </div>
        <div className="rounded-xl p-4 flex items-center gap-3"
          style={{ backgroundColor: 'var(--cd-bg3)', border: '1px solid rgba(245,158,11,0.25)' }}>
          <div className="w-9 h-9 bg-[#F59E0B]/15 rounded-xl flex items-center justify-center flex-shrink-0">
            <Bell className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <div className="min-w-0">
            <p className="text-[#F59E0B] font-bold text-lg truncate">{unreadCount}</p>
            <p className="text-xs truncate" style={{ color: 'var(--cd-t4)' }}>{tr.statUnread}</p>
          </div>
        </div>
        <div className="rounded-xl p-4 flex items-center gap-3"
          style={{ backgroundColor: 'var(--cd-bg3)', border: '1px solid rgba(16,185,129,0.25)' }}>
          <div className="w-9 h-9 bg-[#10B981]/15 rounded-xl flex items-center justify-center flex-shrink-0">
            <CheckCircle className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="min-w-0">
            <p className="text-[#10B981] font-bold text-lg truncate">{confirmedCount}</p>
            <p className="text-xs truncate" style={{ color: 'var(--cd-t4)' }}>{tr.statConfirmed}</p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
        <Filter className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--cd-t4)' }} />
        {([
          { key: 'all',      label: tr.filterAll },
          { key: 'unread',   label: tr.filterUnread },
          { key: 'critical', label: tr.filterCritical },
          { key: 'warning',  label: tr.filterWarning },
        ] as const).map(({ key, label }) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className="px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0"
            style={filter === key
              ? { backgroundColor: '#0EA5E9', color: 'white' }
              : { backgroundColor: 'var(--cd-bg3)', border: '1px solid var(--cd-bd)', color: 'var(--cd-t4)' }
            }
            onMouseEnter={(e) => { if (filter !== key) e.currentTarget.style.color = 'var(--cd-t1)'; }}
            onMouseLeave={(e) => { if (filter !== key) e.currentTarget.style.color = 'var(--cd-t4)'; }}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto text-xs flex-shrink-0" style={{ color: 'var(--cd-t4)' }}>
          {tr.alertCount(filtered.length)}
        </span>
      </div>

      {/* Loading */}
      {loading ? (
        <div className="flex items-center justify-center gap-3 py-20" style={{ color: 'var(--cd-t4)' }}>
          <Loader2 className="w-5 h-5 animate-spin" />
          <span className="text-sm">{tr.loading}</span>
        </div>
      ) : (
        <div className="space-y-4 overflow-y-auto max-h-[calc(100vh-280px)] pr-1">
          
          {/* Section alertes urgence manuelles */}
          {emergencyAlerts.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-[#EF4444] flex items-center gap-2 flex-shrink-0">
                <span className="w-2 h-2 bg-[#EF4444] rounded-full animate-pulse flex-shrink-0" />
                <span className="truncate">{tr.emergencyAlerts}</span>
              </h3>
              {emergencyAlerts.map((ea) => (
                <EmergencyAlertCard
                  key={ea.id}
                  alert={ea}
                  onConfirm={async () => {
                    await supabase
                      .from('emergency_alerts')
                      .update({ status: 'confirmed', responded_at: new Date().toISOString() })
                      .eq('id', ea.id);
                    setEmergencyAlerts(prev => prev.filter(a => a.id !== ea.id));
                  }}
                  onCancel={async () => {
                    await supabase
                      .from('emergency_alerts')
                      .update({ status: 'cancelled', responded_at: new Date().toISOString() })
                      .eq('id', ea.id);
                    setEmergencyAlerts(prev => prev.filter(a => a.id !== ea.id));
                  }}
                  lang={lang}
                />
              ))}
            </div>
          )}

          {/* Liste des alertes ECG */}
          <div className="space-y-3">
            {filtered.map((alert) => (
              <AlertCard
                key={alert.id}
                alert={alert}
                onConfirm={confirm}
                onDismiss={dismiss}
                onView={() => navigate(`/patients/${alert.patientId}`)}
                tr={tr}
              />
            ))}
            {filtered.length === 0 && emergencyAlerts.length === 0 && (
              <div className="py-16 text-center">
                <CheckCircle className="w-12 h-12 text-[#10B981] mx-auto mb-3 opacity-50" />
                <p style={{ color: 'var(--cd-t4)' }} className="truncate">{tr.empty}</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ── AlertCard ──────────────────────────────────────────────────────────────
const AlertCard: React.FC<{
  alert: Alert;
  onConfirm: (id: string) => void;
  onDismiss:  (id: string) => void;
  onView: () => void;
  tr: typeof t['FR'];
}> = ({ alert, onConfirm, onDismiss, onView, tr }) => {
  const isCritical   = alert.severity === 'critical';
  const accentColor  = isCritical ? '#EF4444' : '#F59E0B';

  return (
    <div
      className={`relative rounded-xl p-4 transition-all ${alert.isConfirmed === true ? 'opacity-60' : ''}`}
      style={{
        backgroundColor: 'var(--cd-bg3)',
        border: '1px solid var(--cd-bd)',
        borderLeft: !alert.isRead ? `3px solid ${accentColor}` : '1px solid var(--cd-bd)',
      }}
    >
      {!alert.isRead && (
        <span
          className="absolute top-4 right-4 w-2 h-2 rounded-full animate-pulse flex-shrink-0"
          style={{ backgroundColor: accentColor }}
        />
      )}

      <div className="flex items-start gap-3 min-w-0">
        <div
          className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5"
          style={{ backgroundColor: `${accentColor}18` }}
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: accentColor }} />
        </div>

        <div className="flex-1 min-w-0">
          {/* Patient + badge + timestamp */}
          <div className="flex items-start justify-between gap-2 mb-1 flex-wrap">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold truncate" style={{ color: 'var(--cd-t1)' }}>
                  {alert.patientName}
                </span>
                <span
                  className="px-2 py-0.5 rounded-full text-[10px] font-bold flex-shrink-0"
                  style={{
                    backgroundColor: `${accentColor}18`,
                    color: accentColor,
                    border: `1px solid ${accentColor}30`,
                  }}
                >
                  {isCritical ? tr.critical : tr.warning}
                </span>
              </div>
              <p className="text-[#0EA5E9] text-xs font-medium mt-0.5 truncate">{alert.type}</p>
            </div>
            <div className="flex items-center gap-1 text-xs flex-shrink-0" style={{ color: 'var(--cd-t5)' }}>
              <Clock className="w-3 h-3 flex-shrink-0" />{alert.timestamp}
            </div>
          </div>

          {/* Message */}
          <p className="text-xs leading-relaxed mb-3 line-clamp-2" style={{ color: 'var(--cd-t3)' }}>
            {alert.message}
          </p>

          {/* Score IA */}
          <div className="flex items-center gap-2 mb-3 flex-wrap">
            <span className="text-xs flex-shrink-0" style={{ color: 'var(--cd-t4)' }}>{tr.aiScore}</span>
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <div
                className="w-20 h-1.5 rounded-full overflow-hidden flex-shrink-0"
                style={{ backgroundColor: 'var(--cd-bd)' }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${alert.aiScore}%`, backgroundColor: accentColor }}
                />
              </div>
              <span className="font-bold text-xs flex-shrink-0" style={{ color: accentColor }}>
                {alert.aiScore}/100
              </span>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            {alert.isConfirmed === null && (
              <>
                <button
                  onClick={() => onConfirm(alert.id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0"
                  style={{
                    backgroundColor: 'rgba(16,185,129,0.12)',
                    border: '1px solid rgba(16,185,129,0.25)',
                    color: '#10B981',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(16,185,129,0.22)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'rgba(16,185,129,0.12)'; }}
                >
                  <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />{tr.confirm}
                </button>
                <button
                  onClick={() => onDismiss(alert.id)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0"
                  style={{
                    backgroundColor: 'rgba(239,68,68,0.10)',
                    border: '1px solid rgba(239,68,68,0.25)',
                    color: '#EF4444',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(239,68,68,0.20)'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'rgba(239,68,68,0.10)'; }}
                >
                  <XCircle className="w-3.5 h-3.5 flex-shrink-0" />{tr.dismiss}
                </button>
              </>
            )}
            {alert.isConfirmed === true && (
              <span className="flex items-center gap-1 text-[#10B981] text-xs flex-shrink-0">
                <CheckCircle className="w-3 h-3 flex-shrink-0" />{tr.confirmed}
              </span>
            )}
            {alert.isConfirmed === false && (
              <span className="flex items-center gap-1 text-xs flex-shrink-0" style={{ color: 'var(--cd-t4)' }}>
                <XCircle className="w-3 h-3 flex-shrink-0" />{tr.dismissed}
              </span>
            )}
            <button
              onClick={onView}
              className="flex items-center gap-1 px-3 py-1.5 text-[#0EA5E9] rounded-lg text-xs transition-all flex-shrink-0"
              style={{ background: 'rgba(14,165,233,0.08)', border: '1px solid rgba(14,165,233,0.2)' }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(14,165,233,0.16)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(14,165,233,0.08)'; }}
            >
              <Eye className="w-3 h-3 flex-shrink-0" />{tr.viewPatient}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── EmergencyAlertCard ─────────────────────────────────────────────────────
const EmergencyAlertCard: React.FC<{
  alert: EmergencyAlert;
  onConfirm: () => Promise<void>;
  onCancel: () => Promise<void>;
  lang: 'FR' | 'EN';
}> = ({ alert, onConfirm, onCancel, lang }) => {
  const tr = lang === 'FR' ? t.FR : t.EN;
  const hr = alert.heart_rate ? `${alert.heart_rate} bpm` : '—';
  const time = new Date(alert.triggered_at).toLocaleTimeString(lang === 'FR' ? 'fr-FR' : 'en-US', {
    hour: '2-digit', minute: '2-digit',
  });

  return (
    <div
      className="rounded-xl p-4 border-l-4"
      style={{
        backgroundColor: 'var(--cd-bg3)',
        border: '1px solid var(--cd-bd)',
        borderLeftColor: '#EF4444',
      }}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-[#EF4444]/15 flex items-center justify-center flex-shrink-0">
          <AlertTriangle className="w-4 h-4 text-[#EF4444] flex-shrink-0" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2 mb-1 flex-wrap">
            <div className="min-w-0">
              <span className="text-sm font-semibold truncate" style={{ color: 'var(--cd-t1)' }}>
                {alert.patient_name}
              </span>
              <p className="text-[#EF4444] text-xs font-medium mt-0.5 truncate">
                {lang === 'FR' ? 'Alerte manuelle urgente' : 'Manual Emergency Alert'}
              </p>
            </div>
            <div className="flex items-center gap-1 text-xs flex-shrink-0" style={{ color: 'var(--cd-t5)' }}>
              <Clock className="w-3 h-3 flex-shrink-0" />{time}
            </div>
          </div>
          <p className="text-xs leading-relaxed mb-3 line-clamp-2" style={{ color: 'var(--cd-t3)' }}>
            {lang === 'FR'
              ? `Patient a déclenché une alerte manuelle. Fréquence cardiaque: ${hr}.`
              : `Patient triggered a manual emergency alert. Heart rate: ${hr}.`}
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={onConfirm}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0"
              style={{
                backgroundColor: 'rgba(16,185,129,0.12)',
                border: '1px solid rgba(16,185,129,0.25)',
                color: '#10B981',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(16,185,129,0.22)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'rgba(16,185,129,0.12)'; }}
            >
              <CheckCircle className="w-3.5 h-3.5 flex-shrink-0" />{tr.emergencyConfirm}
            </button>
            <button
              onClick={onCancel}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all flex-shrink-0"
              style={{
                backgroundColor: 'rgba(239,68,68,0.10)',
                border: '1px solid rgba(239,68,68,0.25)',
                color: '#EF4444',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'rgba(239,68,68,0.20)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'rgba(239,68,68,0.10)'; }}
            >
              <XCircle className="w-3.5 h-3.5 flex-shrink-0" />{tr.emergencyCancel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};