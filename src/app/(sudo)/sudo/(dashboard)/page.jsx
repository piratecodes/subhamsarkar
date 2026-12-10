import { prisma } from "@/lib/prisma";
import { Users, FileText, Plus, Settings as SettingsIcon, LayoutDashboard, ShieldAlert, Bell, Cpu, ArrowUpRight, AlertTriangle } from "lucide-react";
import DashboardTrendsClient from "@/components/admin/dashboard/DashboardTrendsClient";
import DashboardKPIsClient from "@/components/admin/dashboard/DashboardKPIsClient";
import SudoPageHero from "@/components/admin/layout/SudoPageHero";
import { getTokenBucketTelemetry } from "@/lib/rateLimit";
import { parseAssignedServices } from "@/data/serviceOptions";
import Link from "next/link";
import { format } from "date-fns";

export const metadata = {
  title: "Dashboard",
};

function formatUptime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export default async function DashboardPage() {
  const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const [
    dossierCount,
    insightCount,
    leadCount,
    newLeads,
    allLeads,
    recentLeads,
    activeBansCount,
    throttled24h,
    failedAuth24h,
    digestState,
    bucketTelemetry,
    activeSubscribersCount,
    failedPushCount,
    publishedInsightsMeta,
  ] = await Promise.all([
    prisma.dossier.count(),
    prisma.insight.count({ where: { isPublished: true } }),
    prisma.lead.count(),
    prisma.lead.count({ where: { status: "NEW" } }),
    prisma.lead.findMany({ select: { createdAt: true }, orderBy: { createdAt: 'desc' } }),
    prisma.lead.findMany({ take: 5, orderBy: { createdAt: 'desc' } }),
    prisma.blockedIp ? prisma.blockedIp.count({ where: { blockedUntil: { gt: new Date() } } }) : 0,
    prisma.loginAttempt ? prisma.loginAttempt.count({ where: { type: "RATE_LIMIT_429", createdAt: { gte: twentyFourHoursAgo } } }) : 0,
    prisma.loginAttempt ? prisma.loginAttempt.count({ where: { success: false, type: { not: "RATE_LIMIT_429" }, createdAt: { gte: twentyFourHoursAgo } } }) : 0,
    prisma.securityDigestState ? prisma.securityDigestState.findUnique({ where: { id: 1 } }) : null,
    getTokenBucketTelemetry(),
    prisma.pushSubscription ? prisma.pushSubscription.count({ where: { unsubscribedAt: null } }) : 0,
    prisma.pushNotificationQueue ? prisma.pushNotificationQueue.count({ where: { status: "FAILED" } }) : 0,
    prisma.insight.findMany({ where: { isPublished: true }, select: { assignedServices: true } }),
  ]);

  const unassignedInsightsCount = publishedInsightsMeta.filter(
    (item) => parseAssignedServices(item.assignedServices).length === 0
  ).length;

  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  const uptimeLabel = formatUptime(process.uptime());
  const activeBuckets = bucketTelemetry?.totals?.activeBuckets || 0;

  const hasAlerts = activeBansCount > 0 || throttled24h > 0 || failedPushCount > 0;
  const systemHealth = {
    statusLabel: activeBansCount > 0 ? "Guarded" : hasAlerts ? "Attention" : "Optimal",
    subtitle: hasAlerts
      ? `${activeBansCount} bans · ${throttled24h} 429s · ${failedPushCount} push fails`
      : `Uptime ${uptimeLabel} · ${memMb} MB RSS`,
    isWarning: hasAlerts,
  };

  return (
    <div className="space-y-8 pb-12">
      <SudoPageHero 
        title="Command Center"
        description="System overview and core metrics."
        iconNode={<LayoutDashboard className="w-6 h-6 text-primary" />}
        actions={
          <div className="flex items-center gap-3">
            <Link 
              href="/sudo/security"
              className="px-4 py-2 rounded-xl border border-outline/10 bg-surface-container hover:bg-surface-container-high transition-colors flex items-center gap-2 shadow-sm group"
            >
              <span className={`w-1.5 h-1.5 rounded-full animate-pulse ${activeBansCount > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`}></span>
              <span className="text-[10px] uppercase font-black tracking-widest text-secondary group-hover:text-primary transition-colors">
                Perimeter:
              </span>
              <span className="font-mono font-bold text-sm text-on-surface">
                {activeBansCount > 0 ? `${activeBansCount} Quarantined` : 'Nominal'}
              </span>
            </Link>
          </div>
        }
      />

      <DashboardKPIsClient 
        leadCount={leadCount}
        newLeads={newLeads}
        dossierCount={dossierCount}
        insightCount={insightCount}
        systemHealth={systemHealth}
      />

      {/* Platform Telemetry & Runtime Operations Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Link href="/sudo/security" className="p-5 rounded-3xl bg-surface-container-lowest/50 border border-outline/10 hover:border-primary/30 transition-all group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-display font-black uppercase tracking-widest text-secondary flex items-center gap-1.5">
              <ShieldAlert size={13} className="text-primary" />
              Firewall &amp; Buckets
            </span>
            <ArrowUpRight size={14} className="text-on-surface-variant group-hover:text-primary transition-colors" />
          </div>
          <div className="font-display font-black text-xl text-on-surface">
            {activeBuckets} active buckets
          </div>
          <p className="text-[11px] font-mono text-secondary mt-1.5">
            {throttled24h} 429s · {failedAuth24h} auth fails (24h)
          </p>
          <p className="text-[10px] font-mono text-on-surface-variant/70 mt-1">
            Digest: {digestState?.lastDigestAt ? format(new Date(digestState.lastDigestAt), "MMM d, HH:mm") : "Pending 1st run"}
          </p>
        </Link>

        <Link href="/sudo/notifications" className="p-5 rounded-3xl bg-surface-container-lowest/50 border border-outline/10 hover:border-primary/30 transition-all group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-display font-black uppercase tracking-widest text-secondary flex items-center gap-1.5">
              <Bell size={13} className="text-primary" />
              Push Audience &amp; Queue
            </span>
            <ArrowUpRight size={14} className="text-on-surface-variant group-hover:text-primary transition-colors" />
          </div>
          <div className="font-display font-black text-xl text-on-surface">
            {activeSubscribersCount} subscribers
          </div>
          <p className={`text-[11px] font-mono mt-1.5 ${failedPushCount > 0 ? "text-error font-bold" : "text-emerald-400"}`}>
            {failedPushCount > 0 ? `${failedPushCount} failed deliveries` : "Queue delivery healthy"}
          </p>
        </Link>

        <Link href="/sudo/insights" className="p-5 rounded-3xl bg-surface-container-lowest/50 border border-outline/10 hover:border-primary/30 transition-all group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-display font-black uppercase tracking-widest text-secondary flex items-center gap-1.5">
              <FileText size={13} className="text-primary" />
              Service Insights Coverage
            </span>
            <ArrowUpRight size={14} className="text-on-surface-variant group-hover:text-primary transition-colors" />
          </div>
          <div className="font-display font-black text-xl text-on-surface">
            {insightCount - unassignedInsightsCount} / {insightCount} mapped
          </div>
          <p className={`text-[11px] font-mono mt-1.5 flex items-center gap-1 ${unassignedInsightsCount > 0 ? "text-amber-400" : "text-emerald-400"}`}>
            {unassignedInsightsCount > 0 ? (
              <>
                <AlertTriangle size={12} />
                {unassignedInsightsCount} need service tags
              </>
            ) : (
              "All published insights mapped"
            )}
          </p>
        </Link>

        <div className="p-5 rounded-3xl bg-surface-container-lowest/50 border border-outline/10">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-display font-black uppercase tracking-widest text-secondary flex items-center gap-1.5">
              <Cpu size={13} className="text-primary" />
              Node / PM2 Process
            </span>
            <span className="px-2 py-0.5 rounded-full text-[9px] font-mono font-bold uppercase bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
              Online
            </span>
          </div>
          <div className="font-display font-black text-xl text-on-surface">
            {memMb} MB RSS
          </div>
          <p className="text-[11px] font-mono text-secondary mt-1.5">
            Process uptime: {uptimeLabel}
          </p>
        </div>
      </div>

      {/* Leads Trend Chart */}
      <DashboardTrendsClient leads={allLeads} />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-8">
        {/* Recent Activity Widget */}
        <div className="bg-surface-container-lowest/50 backdrop-blur-2xl border border-outline/10 rounded-4xl p-6 lg:p-8 shadow-lg relative overflow-hidden group">
           <div className="absolute inset-0 rounded-4xl border-[0.5px] border-white/5 pointer-events-none" />
           <div className="absolute top-0 right-0 w-64 h-64 bg-primary/5 rounded-full blur-[80px] pointer-events-none group-hover:bg-primary/10 transition-colors duration-700" />
           
           <h3 className="text-sm font-display font-black text-on-surface uppercase tracking-[0.2em] mb-6 relative z-10">Recent Transmissions</h3>
           
           <div className="space-y-3 relative z-10">
             {recentLeads.length > 0 ? (
               recentLeads.map((lead) => (
                 <Link key={lead.id} href="/sudo/leads" className="block p-4 rounded-xl border border-outline/10 bg-surface-container hover:bg-surface-container-highest transition-colors">
                   <div className="flex justify-between items-start mb-2">
                     <span className="font-bold text-on-surface text-sm">{lead.firstName} {lead.lastName || ''}</span>
                     <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-md ${
                        lead.status === 'NEW' ? 'bg-primary/20 text-primary' : 'bg-surface-container-highest text-secondary'
                     }`}>
                       {lead.status}
                     </span>
                   </div>
                   <div className="flex justify-between items-center text-secondary text-xs">
                     <span className="truncate mr-4">{lead.email}</span>
                     <span className="shrink-0">{format(new Date(lead.createdAt), 'MMM d, yyyy')}</span>
                   </div>
                 </Link>
               ))
             ) : (
               <div className="text-center py-16 border border-dashed border-outline/20 rounded-2xl bg-surface-container/30 relative z-10 backdrop-blur-sm">
                 <div className="w-16 h-16 mx-auto bg-surface-container-highest rounded-full flex items-center justify-center mb-4 shadow-inner border border-outline/10">
                   <Users className="w-8 h-8 text-on-surface-variant/50" />
                 </div>
                 <p className="text-on-surface-variant text-[11px] font-bold uppercase tracking-[0.15em]">No incoming leads yet</p>
                 <p className="text-on-surface-variant/50 text-[9px] uppercase tracking-widest mt-2">The pipeline is currently clear</p>
               </div>
             )}
           </div>
        </div>
        
        {/* Quick Actions Widget */}
        <div className="bg-surface-container-lowest/50 backdrop-blur-2xl border border-outline/10 rounded-4xl p-6 lg:p-8 shadow-lg relative overflow-hidden group">
           <div className="absolute inset-0 rounded-4xl border-[0.5px] border-white/5 pointer-events-none" />
           <div className="absolute bottom-0 left-0 w-64 h-64 bg-secondary/5 rounded-full blur-[80px] pointer-events-none group-hover:bg-secondary/10 transition-colors duration-700" />
           
           <h3 className="text-sm font-display font-black text-on-surface uppercase tracking-[0.2em] mb-6 relative z-10">Quick Actions</h3>
           
           <div className="space-y-4 relative z-10">
             <Link href="/sudo/projects" className="group/action w-full flex items-center justify-between px-6 py-5 rounded-2xl bg-surface-container hover:bg-surface-container-highest text-on-surface font-medium transition-all duration-300 border border-outline/10 shadow-sm hover:shadow-md">
               <div className="flex items-center gap-4">
                 <div className="p-2 rounded-xl bg-primary/10 text-primary group-hover/action:scale-110 transition-transform duration-300">
                   <Plus className="w-4 h-4" />
                 </div>
                 <span className="text-[11px] font-black font-display uppercase tracking-[0.15em]">Draft New Dossier</span>
               </div>
               <div className="w-6 h-6 rounded-full border border-outline/10 flex items-center justify-center opacity-0 group-hover/action:opacity-100 -translate-x-4 group-hover/action:translate-x-0 transition-all duration-300">
                 <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-primary"><path d="m9 18 6-6-6-6"/></svg>
               </div>
             </Link>
             
             <Link href="/sudo/insights" className="group/action w-full flex items-center justify-between px-6 py-5 rounded-2xl bg-surface-container hover:bg-surface-container-highest text-on-surface font-medium transition-all duration-300 border border-outline/10 shadow-sm hover:shadow-md">
               <div className="flex items-center gap-4">
                 <div className="p-2 rounded-xl bg-primary/10 text-primary group-hover/action:scale-110 transition-transform duration-300">
                   <FileText className="w-4 h-4" />
                 </div>
                 <span className="text-[11px] font-black font-display uppercase tracking-[0.15em]">Write New Insight</span>
               </div>
               <div className="w-6 h-6 rounded-full border border-outline/10 flex items-center justify-center opacity-0 group-hover/action:opacity-100 -translate-x-4 group-hover/action:translate-x-0 transition-all duration-300">
                 <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-primary"><path d="m9 18 6-6-6-6"/></svg>
               </div>
             </Link>

             <Link href="/sudo/settings" className="group/action w-full flex items-center justify-between px-6 py-5 rounded-2xl bg-surface-container hover:bg-surface-container-highest text-on-surface font-medium transition-all duration-300 border border-outline/10 shadow-sm hover:shadow-md">
               <div className="flex items-center gap-4">
                 <div className="p-2 rounded-xl bg-primary/10 text-primary group-hover/action:scale-110 transition-transform duration-300">
                   <SettingsIcon className="w-4 h-4" />
                 </div>
                 <span className="text-[11px] font-black font-display uppercase tracking-[0.15em]">Update Configuration</span>
               </div>
               <div className="w-6 h-6 rounded-full border border-outline/10 flex items-center justify-center opacity-0 group-hover/action:opacity-100 -translate-x-4 group-hover/action:translate-x-0 transition-all duration-300">
                 <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-primary"><path d="m9 18 6-6-6-6"/></svg>
               </div>
             </Link>
           </div>
        </div>
      </div>
    </div>
  );
}
