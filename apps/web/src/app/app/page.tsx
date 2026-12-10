'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { WorkspaceApp } from '@/components/WorkspaceApp';
import { useAuth } from '@/lib/authContext';

export default function AppPage() {
  const router = useRouter();
  const { user, loading } = useAuth();

  useEffect(() => {
    if (!loading && !user) {
      router.replace('/login');
    }
  }, [user, loading, router]);

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        Verifying session...
      </div>
    );
  }

  return <WorkspaceApp />;
}
