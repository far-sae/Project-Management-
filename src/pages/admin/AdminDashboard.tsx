import { publicMessage } from '@/lib/publicError';
import React, { useState, useEffect } from 'react';
import { supabase } from '@/services/supabase/config';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Users, DollarSign, Clock, TrendingUp, Activity, CreditCard, Loader2, BarChart3, Wrench, Phone } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { UserAnalytics } from './UserAnalytics';
import { RevenueMetrics } from './RevenueMetrics';
import { TrialTracking } from './TrialTracking';
import PublicAdminStats from '@/components/landing/PublicAdminStats';
import { toast } from 'sonner';
import { NobodyRunsTheSite, SetupCheck } from '@/components/crmHub/SetupCheck';
import { useInternalsVisible } from '@/hooks/useInternalsVisible';
import { APP_OWNERS } from '@/lib/platform';
import { useAuth } from '@/context/AuthContext';
import { isAppOwner } from '@/lib/app-owner';
import { NumberRequests } from './NumberRequests';
import { HeaderClock } from '@/components/time/HeaderClock';

interface AdminStats {
  totalUsers: number;
  newUsersThisMonth: number;
  activeTrials: number;
  activeSubscriptions: number;
  totalRevenue: number;
  revenueGrowth: number;
  trialConversionRate: number;
  churnRate: number;
}

export const AdminDashboard: React.FC = () => {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  // How the site is set up: for the people who run it, here and nowhere a customer goes.
  const showSetup = useInternalsVisible();
  // Number requests are answered by the people who run the site only (the server checks this too).
  const { user } = useAuth();
  const showNumbers = isAppOwner(user?.userId);
  const [params] = useSearchParams();
  const askedTab = params.get('tab');
  const firstTab = askedTab === 'numbers' && showNumbers ? 'numbers' : 'users';

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const { data: users, error: usersError } = await supabase
          .from('user_profiles')
          .select('*');

        if (usersError) throw usersError;

        const totalUsers = users?.length || 0;
        const monthStart = new Date();
        monthStart.setDate(1);
        monthStart.setHours(0, 0, 0, 0);

        let newUsersThisMonth = 0;
        let activeTrials = 0;
        let activeSubscriptions = 0;

        const { data: subscriptions, error: subError } = await supabase
          .from('subscriptions')
          .select('*');

        if (subError) throw subError;

        users?.forEach((user) => {
          if (new Date(user.created_at) >= monthStart) newUsersThisMonth++;
        });

        subscriptions?.forEach((sub) => {
          if (sub.status === 'trial' || (sub.status === 'active' && sub.plan === 'trial')) activeTrials++;
          else if (sub.status === 'active' || sub.status === 'starter') activeSubscriptions++;
        });

        const trialConversionRate = activeTrials + activeSubscriptions > 0
          ? Math.round((activeSubscriptions / (activeTrials + activeSubscriptions)) * 100)
          : 0;

        const cancelledOrExpired = subscriptions?.filter(
          s => s.status === 'cancelled' || s.status === 'expired'
        ).length ?? 0;
        const totalSubs = (activeTrials + activeSubscriptions + cancelledOrExpired) || 1;
        const churnRate = Math.round((cancelledOrExpired / totalSubs) * 1000) / 10;

        const totalRevenue = activeSubscriptions * 7.99 * 12;
        const revenueGrowth = 0;

        setStats({
          totalUsers,
          newUsersThisMonth,
          activeTrials,
          activeSubscriptions,
          totalRevenue,
          revenueGrowth,
          trialConversionRate,
          churnRate,
        });
      } catch (error) {
        toast.error(
          publicMessage(error, 'Failed to load admin stats')
        );
      } finally {
        setLoading(false);
      }
    };

    fetchStats();
  }, []);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-orange-500" />
      </div>
    );
  }

  const statCards = [
    {
      title: 'Total Users',
      value: stats?.totalUsers || 0,
      subValue: `+${stats?.newUsersThisMonth || 0} this month`,
      icon: Users,
      color: 'text-blue-500',
      bgColor: 'bg-blue-50',
    },
    {
      title: 'Total Revenue',
      value: `$${(stats?.totalRevenue || 0).toLocaleString()}`,
      subValue: `+${stats?.revenueGrowth || 0}% from last month`,
      icon: DollarSign,
      color: 'text-green-500',
      bgColor: 'bg-green-50',
    },
    {
      title: 'Active Trials',
      value: stats?.activeTrials || 0,
      subValue: `${stats?.trialConversionRate || 0}% conversion rate`,
      icon: Clock,
      color: 'text-orange-500',
      bgColor: 'bg-orange-50',
    },
    {
      title: 'Active Subscriptions',
      value: stats?.activeSubscriptions || 0,
      subValue: `${stats?.churnRate || 0}% churn rate`,
      icon: TrendingUp,
      color: 'text-purple-500',
      bgColor: 'bg-purple-50',
    },
  ];

  return (
    <div className="min-h-screen bg-background">
      <div className="p-8">
        <div className="mb-8 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold text-foreground">Admin Dashboard</h1>
            <p className="text-muted-foreground">Monitor your app's performance and user metrics</p>
          </div>
          {/* Outside the app's frame there is no phone bar: the page has both, the icon on a phone. */}
          <HeaderClock variant="both" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
          {statCards.map((stat, index) => {
            const Icon = stat.icon;
            return (
              <Card key={index}>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">
                    {stat.title}
                  </CardTitle>
                  <div className={`p-2 rounded-lg ${stat.bgColor}`}>
                    <Icon className={`h-4 w-4 ${stat.color}`} />
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{stat.value}</div>
                  <p className="text-xs text-muted-foreground mt-1">{stat.subValue}</p>
                </CardContent>
              </Card>
            );
          })}
        </div>

        <NobodyRunsTheSite owners={APP_OWNERS} />

        <Tabs defaultValue={firstTab} className="space-y-4">
          <TabsList className="bg-card border">
            <TabsTrigger value="users" className="data-[state=active]:bg-orange-50">
              <Users className="w-4 h-4 mr-2" />User Analytics
            </TabsTrigger>
            <TabsTrigger value="revenue" className="data-[state=active]:bg-orange-50">
              <CreditCard className="w-4 h-4 mr-2" />Revenue Metrics
            </TabsTrigger>
            <TabsTrigger value="trials" className="data-[state=active]:bg-orange-50">
              <Activity className="w-4 h-4 mr-2" />Trial Tracking
            </TabsTrigger>
            <TabsTrigger value="stats" className="data-[state=active]:bg-orange-50">
              <BarChart3 className="w-4 h-4 mr-2" />Service Stats
            </TabsTrigger>
            {showNumbers && <TabsTrigger value="numbers" className="data-[state=active]:bg-orange-50"><Phone className="w-4 h-4 mr-2" />Number requests</TabsTrigger>}
            {showSetup && <TabsTrigger value="setup" className="data-[state=active]:bg-orange-50"><Wrench className="w-4 h-4 mr-2" />Set-up check</TabsTrigger>}
          </TabsList>

          <TabsContent value="users"><UserAnalytics /></TabsContent>
          <TabsContent value="revenue"><RevenueMetrics /></TabsContent>
          <TabsContent value="trials"><TrialTracking /></TabsContent>
          <TabsContent value="stats"><PublicAdminStats /></TabsContent>
          {showNumbers && <TabsContent value="numbers"><NumberRequests /></TabsContent>}
          {showSetup && <TabsContent value="setup"><SetupCheck /></TabsContent>}
        </Tabs>
      </div>
    </div>
  );
};

export default AdminDashboard;
