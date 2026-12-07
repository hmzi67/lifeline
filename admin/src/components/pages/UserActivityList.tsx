import React, { useEffect, useState } from 'react';
import {
    Apple,
    Droplet,
    Dumbbell,
    Flower2,
    Moon,
    Pill,
    Scale,
    Timer,
    Trophy,
    Utensils,
    type LucideIcon,
} from 'lucide-react';
import { userService } from '@/services/userService';
import { handleApiError } from '@/services/crudService';
import type { AdminUserActivity, UserActivityKind } from '@/types/user.types';

const ICONS: Record<UserActivityKind, LucideIcon> = {
    meal: Utensils,
    food: Apple,
    water: Droplet,
    sleep: Moon,
    weight: Scale,
    fast: Timer,
    medication: Pill,
    meditation: Flower2,
    workout: Dumbbell,
    challenge: Trophy,
};

// Sleep, water and fasts can be saved with a date only: their time would read as a made-up midnight.
const isMidnightUtc = (date: Date) => date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0;

const dayLabel = (date: Date) =>
    date.toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });

const timeLabel = (date: Date) => date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/** The user's logged entries of the last 30 days, newest first, grouped by day (the Users page's View Activity). */
const UserActivityList: React.FC<{ userId: string }> = ({ userId }) => {
    const [activity, setActivity] = useState<AdminUserActivity | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setActivity(null);
        setError(null);
        userService.getUserActivity(userId)
            .then(res => { if (!cancelled) setActivity(res.data); })
            .catch(err => { if (!cancelled) setError(handleApiError(err)); });
        return () => { cancelled = true; };
    }, [userId]);

    if (error) return <div className="text-sm text-red-600">Couldn&apos;t load this user&apos;s activity: {error}</div>;
    if (!activity) {
        return (
            <div className="flex items-center gap-2 text-sm text-gray-500" role="status">
                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600" />
                Loading activity...
            </div>
        );
    }
    if (activity.items.length === 0) {
        return <div className="text-sm text-gray-400">Nothing logged in the last {activity.days} days.</div>;
    }

    // Group by the day the entry belongs to (date-only entries by their UTC date, others by local time).
    const groups: { label: string; items: (AdminUserActivity['items'][number] & { date: Date; dateOnly: boolean })[] }[] = [];
    for (const item of activity.items) {
        const date = new Date(item.at);
        const dateOnly = isMidnightUtc(date);
        const label = dateOnly
            ? dayLabel(new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
            : dayLabel(date);
        const last = groups[groups.length - 1];
        if (last?.label === label) last.items.push({ ...item, date, dateOnly });
        else groups.push({ label, items: [{ ...item, date, dateOnly }] });
    }

    return (
        <div className="space-y-4">
            <div className="text-xs text-gray-500">
                {activity.items.length} {activity.items.length === 1 ? 'entry' : 'entries'} in the last {activity.days} days
            </div>
            {groups.map(group => (
                <div key={group.label} className="space-y-2">
                    <div className="text-sm font-medium">{group.label}</div>
                    {group.items.map((item, index) => {
                        const Icon = ICONS[item.kind] ?? Utensils;
                        return (
                            <div key={`${item.at}-${index}`} className="flex items-start gap-3">
                                <Icon className="w-5 h-5 text-gray-500 mt-0.5 shrink-0" />
                                <div className="min-w-0 flex-1">
                                    <div className="text-sm text-gray-800 break-words">{item.title}</div>
                                    {item.detail && <div className="text-xs text-gray-500 break-words">{item.detail}</div>}
                                </div>
                                {!item.dateOnly && <div className="text-xs text-gray-400 shrink-0">{timeLabel(item.date)}</div>}
                            </div>
                        );
                    })}
                </div>
            ))}
        </div>
    );
};

export default UserActivityList;
