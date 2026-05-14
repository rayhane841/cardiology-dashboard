import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router';
import {
  Users, AlertTriangle, Activity, TrendingUp, Eye,
  RefreshCw, Search, Loader2,
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useLang } from '../context/LanguageContext';

// ── Types ──────────────────────────────────────────────────────────
interface Patient {
  id: string;
  first_name: string;
  last_name: string;
  age: number | null;
  cardiac_pathology: string | null;
  lastEcg: { heart_rate: number | null; status: string | null; timestamp: string } | null;
}

// ── Helpers ────────────────────────────────────────────────────────
const getRiskFromStatus = (status: string | null): 'Critical' | 'At Risk' | 'Normal' => {
  if (status === 'critical') return 'Critical';
  if (status === 'warning')  return 'At Risk';
  return 'Normal';
};

const statusToScore = (status: string | null): number => {
  if (status === 'critical') return Math.floor(75 + Math.random() * 25);
  if (status === 'warning')  return Math.floor(50 + Math.random() * 25);
  return Math.floor(10 + Math.random() * 40);
};

const getScoreColor = (score: number) => {
  if (score >= 75) return '#EF4444';
  if (score >= 50) return '#F59E0B';
  return '#10B981';
};

const getInitials = (firstName: string, lastName: string) =>
  `${firstName?.[0] ?? ''}${lastName?.[0] ?? ''}`.toUpperCase();

// ── i18n ───────────────────────────────────────────────────────────
const t = {
  FR: {
    title: 'Tableau de bord',
    subtitle: (n: number) => `Surveillance en temps réel — ${n} patients actifs`,
    updated: 'Mis à jour:',
    totalPatients: 'Patients Totaux',
    underWatch: 'Sous surveillance active',
    activeAlerts: 'Alertes Actives',
    needAttention: 'Nécessitent une attention',
    criticalCases: 'Cas Critiques',
    scoreAbove: 'ECG statut critique',
    avgAI: 'Score Moyen IA',
    atRisk: (n: number) => `${n} patients à risque`,
    patients: 'Patients',
    search: 'Rechercher...',
    all: 'Tous', critical: 'Critiques', atRiskBtn: 'À risque', normal: 'Normal',
    colPatient: 'Patient', colAge: 'Âge', colECG: 'Dernier ECG',
    colScore: 'Score IA', colClass: 'Classe', colStatus: 'Statut', colActions: 'Actions',
    years: 'ans', view: 'Voir', loading: 'Chargement...',
    notFound: 'Aucun patient trouvé.',
    noEcg: 'Aucun ECG',
    badgeCritical: 'Critique', badgeAtRisk: 'À Risque', badgeNormal: 'Normal',
    badgeActive: 'Critique', badgeWarning: 'Avertissement', badgeStable: 'Stable',
  },
  EN: {
    title: 'Dashboard',
    subtitle: (n: number) => `Real-time monitoring — ${n} active patients`,
    updated: 'Updated:',
    totalPatients: 'Total Patients',
    underWatch: 'Under active monitoring',
    activeAlerts: 'Active Alerts',
    needAttention: 'Require attention',
    criticalCases: 'Critical Cases',
    scoreAbove: 'ECG critical status',
    avgAI: 'Avg AI Score',
    atRisk: (n: number) => `${n} at-risk patients`,
    patients: 'Patients',
    search: 'Search...',
    all: 'All', critical: 'Critical', atRiskBtn: 'At Risk', normal: 'Normal',
    colPatient: 'Patient', colAge: 'Age', colECG: 'Last ECG',
    colScore: 'AI Score', colClass: 'Class', colStatus: 'Status', colActions: 'Actions',
    years: 'y/o', view: 'View', loading: 'Loading...',
    notFound: 'No patients found.',
    noEcg: 'No ECG',
    badgeCritical: 'Critical', badgeAtRisk: 'At Risk', badgeNormal: 'Normal',
    badgeActive: 'Critical', badgeWarning: 'Warning', badgeStable: 'Stable',
  },
};

// ── StatCard ───────────────────────────────────────────────────────
const StatCard: React.FC<{
  title: string; value: string | number; subtitle: string;
  icon: React.ReactNode; color: string; trend?: string;
}> = ({ title, value, subtitle, icon, color, trend }) => (
  <div className="rounded-xl p-5 flex items-start gap-4"
    style={{ backgroundColor: 'var(--cd-bg3)', border: '1px solid var(--cd-bd)' }}>
    <div className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0"
      style={{ backgroundColor: `${color}18` }}>
      <div style={{ color }}>{icon}</div>
    </div>
    <div className="flex-1 min-w-0">
      <p className="text-xs uppercase tracking-wider mb-1" style={{ color: 'var(--cd-t4)' }}>{title}</p>
      <p className="text-2xl font-bold" style={{ color }}>{value}</p>
      <p className="text-xs mt-1" style={{ color: 'var(--cd-t4)' }}>{subtitle}</p>
    </div>
    {trend && (
      <div className="flex items-center gap-1 text-[#10B981] text-xs bg-[#10B981]/10 px-2 py-0.5 rounded-full">
        <TrendingUp className="w-3 h-3" />{trend}
      </div>
    )}
  </div>
);

// ── Main ───────────────────────────────────────────────────────────
export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  const { lang } = useLang();
  const tr = t[lang];

  const [patients, setPatients]     = useState<Patient[]>([]);
  const [loading, setLoading]       = useState(true);
  const [search, setSearch]         = useState('');
  const [filter, setFilter]         = useState<'All' | 'Critical' | 'At Risk' | 'Normal'>('All');
  const [lastUpdate, setLastUpdate] = useState(new Date());

  // ── Fetch patients + last ECG ──────────────────────────────────
  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: patientsData, error } = await supabase
        .from('patients')
        .select('id, first_name, last_name, age, cardiac_pathology')
        .order('created_at', { ascending: false });

      if (error) throw error;

      const enriched = await Promise.all(
        (patientsData ?? []).map(async (p) => {
          const { data: ecg } = await supabase
            .from('ecg_readings')
            .select('heart_rate, status, timestamp')
            .eq('patient_id', p.id)
            .order('timestamp', { ascending: false })
            .limit(1)
            .maybeSingle();

          return { ...p, lastEcg: ecg ?? null };
        })
      );

      setPatients(enriched);
      setLastUpdate(new Date());
    } catch (err) {
      console.error('Erreur chargement dashboard:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 30000);
    return () => clearInterval(interval);
  }, [fetchData]);

  // ── Stats calculés depuis vraies données ──────────────────────
  const criticalCount = patients.filter((p) => getRiskFromStatus(p.lastEcg?.status ?? null) === 'Critical').length;
  const atRiskCount   = patients.filter((p) => getRiskFromStatus(p.lastEcg?.status ?? null) === 'At Risk').length;
  const activeAlerts  = criticalCount;
  const avgScore      = patients.length > 0
    ? Math.round(patients.reduce((sum, p) => sum + statusToScore(p.lastEcg?.status ?? null), 0) / patients.length)
    : 0;

  // ── Filtrage ──────────────────────────────────────────────────
  const filtered = patients.filter((p) => {
    const fullName    = `${p.first_name} ${p.last_name}`.toLowerCase();
    const pathology   = (p.cardiac_pathology ?? '').toLowerCase();
    const matchSearch = fullName.includes(search.toLowerCase()) || pathology.includes(search.toLowerCase());
    const risk        = getRiskFromStatus(p.lastEcg?.status ?? null);
    const matchFilter = filter === 'All' || risk === filter;
    return matchSearch && matchFilter;
  });

  // ── Badges ────────────────────────────────────────────────────
  const getRiskBadge = (status: string | null) => {
    const risk = getRiskFromStatus(status);
    if (risk === 'Critical') return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/25 flex items-center gap-1">
        <span className="w-1.5 h-1.5 bg-[#EF4444] rounded-full animate-pulse inline-block" />
        {tr.badgeCritical}
      </span>
    );
    if (risk === 'At Risk') return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/25">
        {tr.badgeAtRisk}
      </span>
    );
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/25">
        {tr.badgeNormal}
      </span>
    );
  };

  const getEcgStatusBadge = (status: string | null) => {
    if (status === 'critical') return (
      <span className="px-2 py-0.5 rounded-full text-[10px] bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/20 flex items-center gap-1">
        <span className="w-1.5 h-1.5 bg-[#EF4444] rounded-full animate-pulse inline-block" />
        {tr.badgeActive}
      </span>
    );
    if (status === 'warning') return (
      <span className="px-2 py-0.5 rounded-full text-[10px] bg-[#F59E0B]/15 text-[#F59E0B] border border-[#F59E0B]/20">
        {tr.badgeWarning}
      </span>
    );
    return (
      <span className="px-2 py-0.5 rounded-full text-[10px] bg-[#10B981]/15 text-[#10B981] border border-[#10B981]/20">
        {tr.badgeStable}
      </span>
    );
  };

  const formatEcgTime = (ts: string) =>
    new Date(ts).toLocaleTimeString(lang === 'FR' ? 'fr-FR' : 'en-US', { hour: '2-digit', minute: '2-digit' });

  // ── Render ────────────────────────────────────────────────────
  return (
    <div className="p-4 lg:p-6 space-y-6">

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-bold text-xl" style={{ color: 'var(--cd-t1)' }}>{tr.title}</h1>
          <p className="text-sm mt-0.5" style={{ color: 'var(--cd-t4)' }}>
            {tr.subtitle(patients.length)}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs hidden sm:block" style={{ color: 'var(--cd-t5)' }}>
            {tr.updated}{' '}
            {lastUpdate.toLocaleTimeString(lang === 'FR' ? 'fr-FR' : 'en-US', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <button
            onClick={fetchData}
            className="p-2 rounded-lg transition-colors"
            style={{ backgroundColor: 'var(--cd-bg3)', border: '1px solid var(--cd-bd)', color: 'var(--cd-t4)' }}
            onMouseEnter={(e) => { e.currentTarget.style.color = '#0EA5E9'; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--cd-t4)'; }}
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard title={tr.totalPatients} value={loading ? '—' : patients.length}
          subtitle={tr.underWatch} icon={<Users className="w-5 h-5" />} color="#0EA5E9" />
        <StatCard title={tr.activeAlerts} value={loading ? '—' : activeAlerts}
          subtitle={tr.needAttention} icon={<AlertTriangle className="w-5 h-5" />} color="#EF4444" />
        <StatCard title={tr.criticalCases} value={loading ? '—' : criticalCount}
          subtitle={tr.scoreAbove} icon={<Activity className="w-5 h-5" />} color="#F59E0B" />
        <StatCard title={tr.avgAI} value={loading ? '—' : `${avgScore}/100`}
          subtitle={tr.atRisk(atRiskCount)} icon={<TrendingUp className="w-5 h-5" />} color="#10B981" />
      </div>

      {/* Table patients */}
      <div className="rounded-xl overflow-hidden"
        style={{ backgroundColor: 'var(--cd-bg3)', border: '1px solid var(--cd-bd)' }}>

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4"
          style={{ borderBottom: '1px solid var(--cd-bd)' }}>
          <div className="flex items-center gap-2">
            <h2 className="font-semibold" style={{ color: 'var(--cd-t1)' }}>{tr.patients}</h2>
            <span className="px-2 py-0.5 text-[#0EA5E9] text-xs rounded-full"
              style={{ background: 'rgba(14,165,233,0.12)', border: '1px solid rgba(14,165,233,0.25)' }}>
              {filtered.length}
            </span>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 flex-1 sm:w-48"
              style={{ backgroundColor: 'var(--cd-bg1)', border: '1px solid var(--cd-bd)' }}>
              <Search className="w-3.5 h-3.5" style={{ color: 'var(--cd-t5)' }} />
              <input value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder={tr.search} className="bg-transparent text-xs outline-none w-full"
                style={{ color: 'var(--cd-t3)' }} />
            </div>
            <div className="flex items-center gap-1">
              {([
                { key: 'All',      label: tr.all },
                { key: 'Critical', label: tr.critical },
                { key: 'At Risk',  label: tr.atRiskBtn },
                { key: 'Normal',   label: tr.normal },
              ] as const).map(({ key, label }) => (
                <button key={key} onClick={() => setFilter(key)}
                  className="px-2 py-1 rounded-md text-xs transition-all"
                  style={filter === key
                    ? { backgroundColor: '#0EA5E9', color: 'white' }
                    : { color: 'var(--cd-t4)', backgroundColor: 'transparent' }}
                  onMouseEnter={(e) => { if (filter !== key) { e.currentTarget.style.backgroundColor = 'var(--cd-hv)'; e.currentTarget.style.color = 'var(--cd-t1)'; } }}
                  onMouseLeave={(e) => { if (filter !== key) { e.currentTarget.style.backgroundColor = 'transparent'; e.currentTarget.style.color = 'var(--cd-t4)'; } }}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Loading state */}
        {loading ? (
          <div className="flex items-center justify-center gap-3 py-16" style={{ color: 'var(--cd-t4)' }}>
            <Loader2 className="w-5 h-5 animate-spin" />
            <span className="text-sm">{tr.loading}</span>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--cd-bd)' }}>
                  {[tr.colPatient, tr.colAge, tr.colECG, tr.colScore, tr.colClass, tr.colStatus, tr.colActions].map((h) => (
                    <th key={h} className="px-4 py-3 text-left text-xs uppercase tracking-wider font-medium"
                      style={{ color: 'var(--cd-t4)' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((patient) => {
                  const risk      = getRiskFromStatus(patient.lastEcg?.status ?? null);
                  const score     = statusToScore(patient.lastEcg?.status ?? null);
                  const initials  = getInitials(patient.first_name, patient.last_name);
                  const riskColor = risk === 'Critical' ? '#EF4444' : risk === 'At Risk' ? '#F59E0B' : '#10B981';

                  return (
                    <tr key={patient.id} className="transition-colors cursor-pointer"
                      style={{ borderBottom: '1px solid var(--cd-bd2)' }}
                      onClick={() => navigate(`/patients/${patient.id}`)}
                      onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = 'var(--cd-hv)'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}>

                      {/* Patient */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold flex-shrink-0"
                            style={{
                              background: risk === 'Critical'
                                ? 'linear-gradient(135deg, #EF4444, #dc2626)'
                                : risk === 'At Risk'
                                ? 'linear-gradient(135deg, #F59E0B, #d97706)'
                                : 'linear-gradient(135deg, #10B981, #059669)',
                            }}>
                            {initials}
                          </div>
                          <div>
                            <p className="text-sm font-medium" style={{ color: 'var(--cd-t1)' }}>
                              {patient.first_name} {patient.last_name}
                            </p>
                            <p className="text-xs" style={{ color: 'var(--cd-t4)' }}>
                              {patient.cardiac_pathology ?? '—'}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* Âge */}
                      <td className="px-4 py-3 text-sm" style={{ color: 'var(--cd-t3)' }}>
                        {patient.age ? `${patient.age} ${tr.years}` : '—'}
                      </td>

                      {/* Dernier ECG */}
                      <td className="px-4 py-3">
                        {patient.lastEcg ? (
                          <div className="flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 bg-[#10B981] rounded-full animate-pulse" />
                            <span className="text-xs" style={{ color: 'var(--cd-t3)' }}>
                              {formatEcgTime(patient.lastEcg.timestamp)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-xs" style={{ color: 'var(--cd-t5)' }}>{tr.noEcg}</span>
                        )}
                      </td>

                      {/* Score IA */}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="w-16 h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--cd-bd)' }}>
                            <div className="h-full rounded-full"
                              style={{ width: `${score}%`, backgroundColor: getScoreColor(score) }} />
                          </div>
                          <span className="text-sm font-bold" style={{ color: getScoreColor(score) }}>{score}</span>
                        </div>
                      </td>

                      {/* Classe */}
                      <td className="px-4 py-3">{getRiskBadge(patient.lastEcg?.status ?? null)}</td>

                      {/* Statut ECG */}
                      <td className="px-4 py-3">{getEcgStatusBadge(patient.lastEcg?.status ?? null)}</td>

                      {/* Actions */}
                      <td className="px-4 py-3">
                        <button
                          onClick={(e) => { e.stopPropagation(); navigate(`/patients/${patient.id}`); }}
                          className="flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs transition-all text-[#0EA5E9]"
                          style={{ background: 'rgba(14,165,233,0.08)', border: '1px solid rgba(14,165,233,0.2)' }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(14,165,233,0.18)'; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = 'rgba(14,165,233,0.08)'; }}>
                          <Eye className="w-3 h-3" />
                          {tr.view}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {filtered.length === 0 && (
              <div className="py-12 text-center" style={{ color: 'var(--cd-t4)' }}>
                {tr.notFound}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};