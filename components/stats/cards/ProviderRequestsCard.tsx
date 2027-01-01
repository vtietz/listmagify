'use client';

import { Activity } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { ProviderRequestStats } from '@/lib/metrics/providerRequests';

interface ProviderRequestsCardProps {
  data?: ProviderRequestStats[] | undefined;
  isLoading: boolean;
}

/** Shows which endpoints use up the provider quota. */
export function ProviderRequestsCard({ data = [], isLoading }: ProviderRequestsCardProps) {
  const total = data.reduce((sum, row) => sum + row.lastDay, 0);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Activity className="h-5 w-5" />
          Provider API Requests
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {total} requests in the last 24 hours. Items are entries requested by ID, which Spotify may charge one by one.
        </p>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{isLoading ? 'Loading...' : 'No requests recorded'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-2 pr-4 font-medium">Endpoint</th>
                  <th className="py-2 pr-4 font-medium">Source</th>
                  <th className="py-2 pr-4 text-right font-medium">This hour</th>
                  <th className="py-2 pr-4 text-right font-medium">24 h</th>
                  <th className="py-2 pr-4 text-right font-medium">Items (24 h)</th>
                  <th className="py-2 text-right font-medium">429s (24 h)</th>
                </tr>
              </thead>
              <tbody>
                {data.map((row) => (
                  <tr key={`${row.provider}:${row.source}:${row.endpoint}`} className="border-b last:border-0">
                    <td className="py-2 pr-4 font-mono text-xs">{row.provider} {row.endpoint}</td>
                    <td className="py-2 pr-4">{row.source}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{row.currentHour}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{row.lastDay}</td>
                    <td className="py-2 pr-4 text-right tabular-nums">{row.itemsLastDay}</td>
                    <td className={`py-2 text-right tabular-nums ${row.rateLimitedLastDay > 0 ? 'font-medium text-red-500' : ''}`}>
                      {row.rateLimitedLastDay}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
