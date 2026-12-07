import React, { useEffect, useState } from 'react';
import {
    Activity,
    Calendar,
    Clock,
    Crown,
    Dumbbell,
    Gift,
    Mail,
    Ruler,
    Target,
    User,
    UserCheck,
    Utensils,
    type LucideIcon,
} from 'lucide-react';
import { userService } from '@/services/userService';
import { handleApiError } from '@/services/crudService';
import type { AdminUserDetails } from '@/types/user.types';

const formatDate = (value: string | null | undefined) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
};

const formatDateTime = (value: string | null | undefined) => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

/** "weight_loss" / "Lose weight" / "male" → readable text. */
const readable = (value: string | null | undefined) => (value ? capitalize(value.replace(/_/g, ' ').trim()) : '');

const joinParts = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');

const SIGN_IN_NAMES = { email: 'Email & password', google: 'Google', apple: 'Apple' } as const;

const PAYMENT_METHODS: Record<string, string> = { stripe: 'card', app_store: 'App Store', trial: 'free trial' };

// Labels for the activity counts, in the order they are shown.
const ACTIVITY_LABELS: [keyof Omit<AdminUserDetails['activity'], 'days'>, string][] = [
    ['meals', 'Plan meals'],
    ['foods', 'Food logs'],
    ['water', 'Water'],
    ['sleep', 'Sleep'],
    ['weights', 'Weigh-ins'],
    ['fasts', 'Fasts'],
    ['medicationDoses', 'Doses taken'],
    ['workouts', 'Workouts'],
    ['meditations', 'Meditations'],
];

const Row: React.FC<{ icon: LucideIcon; label: string; children: React.ReactNode }> = ({ icon: Icon, label, children }) => (
    <div className="flex items-start gap-3">
        <Icon className="w-5 h-5 text-gray-500 mt-0.5 shrink-0" />
        <div className="min-w-0">
            <div className="text-sm font-medium">{label}</div>
            <div className="text-sm text-gray-600 break-words">{children}</div>
        </div>
    </div>
);

const Muted: React.FC<{ children: React.ReactNode }> = ({ children }) => <span className="text-gray-400">{children}</span>;

const subscriptionText = (s: AdminUserDetails['subscription']) => {
    if (s.vip) {
        const how = s.method ? ` (${PAYMENT_METHODS[s.method] ?? s.method})` : '';
        if (!s.vipUntil) return `VIP${how}`;
        return `VIP until ${formatDate(s.vipUntil)}${how}${s.cancelsAtPeriodEnd ? ', cancelled: ends then' : ''}`;
    }
    if (s.freeWeek.active) return `Free week, ends ${formatDate(s.freeWeek.endsAt)}`;
    if (s.freeWeek.endsAt) return `Not VIP · free week ended ${formatDate(s.freeWeek.endsAt)}`;
    return 'Not VIP · free week not started';
};

const latestPaymentText = (p: NonNullable<AdminUserDetails['subscription']['latestPayment']>) =>
    `Last payment: ${joinParts(
        p.planName,
        p.amount !== null && `$${p.amount.toFixed(2)}`,
        p.method && (PAYMENT_METHODS[p.method] ?? p.method),
        p.status?.toLowerCase(),
        formatDate(p.createdAt),
    )}`;

const profileLines = (p: NonNullable<AdminUserDetails['profile']>) => {
    // The unit field keeps what the user typed ("5.8ft", "173lbs") when it isn't plain cm/kg.
    const typed = (unit: string | null) => (unit && /^\s*\d/.test(unit) && !/cm|kg/i.test(unit) ? ` (${unit})` : '');
    const body = joinParts(
        readable(p.gender),
        p.age !== null && `${p.age} years`,
        p.heightCm !== null && `${p.heightCm} cm${typed(p.heightUnit)}`,
        p.weightKg !== null && `${p.weightKg} kg${typed(p.weightUnit)}`,
        p.goalWeight !== null && `goal ${p.goalWeight} kg`,
    );
    const latest = p.latestWeight?.kg != null
        ? `Latest weigh-in ${p.latestWeight.kg} kg on ${formatDate(p.latestWeight.date)}`
        : '';
    return [body || 'No body details', latest].filter(Boolean);
};

const goalLines = (p: NonNullable<AdminUserDetails['profile']>) => {
    const first = joinParts(
        readable(p.goal),
        p.dietType.length > 0 && `Diet: ${p.dietType.join(', ')}`,
        p.fitnessLevel && `Fitness: ${p.fitnessLevel}`,
    );
    const second = joinParts(
        p.bodyFocusArea.length > 0 && `Focus: ${p.bodyFocusArea.join(', ')}`,
        p.isDiabetic === true && 'Diabetic',
        p.allergenFood.length > 0 && `Avoids: ${p.allergenFood.join(', ')}`,
        p.physicalLimitations && `Limitations: ${p.physicalLimitations}`,
        p.motivationFor && `Motivation: ${readable(p.motivationFor)}`,
    );
    return [first, second].filter(Boolean);
};

const Lines: React.FC<{ lines: string[]; empty: string }> = ({ lines, empty }) =>
    lines.length === 0 ? <Muted>{empty}</Muted> : <>{lines.map(line => <div key={line}>{line}</div>)}</>;

interface Props {
    userId: string;
    email?: string;
    statusBadge: React.ReactNode;
}

/** The body of the Users page's details pop-up: everything the database holds about one user. */
const UserDetailsBody: React.FC<Props> = ({ userId, email, statusBadge }) => {
    const [details, setDetails] = useState<AdminUserDetails | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setDetails(null);
        setError(null);
        userService.getUserDetails(userId)
            .then(res => { if (!cancelled) setDetails(res.data); })
            .catch(err => { if (!cancelled) setError(handleApiError(err)); });
        return () => { cancelled = true; };
    }, [userId]);

    const d = details;

    return (
        <div className="space-y-4">
            <Row icon={Mail} label="Email">
                {d?.email ?? email}
                {d && !d.isEmailVerified && <Muted> · not verified</Muted>}
            </Row>

            <Row icon={UserCheck} label="Status">
                <div className="mt-1">{statusBadge}</div>
            </Row>

            {error && <div className="text-sm text-red-600">Couldn&apos;t load this user&apos;s details: {error}</div>}
            {!d && !error && (
                <div className="flex items-center gap-2 text-sm text-gray-500" role="status">
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600" />
                    Loading details...
                </div>
            )}

            {d && (
                <>
                    <Row icon={Calendar} label="Signed Up">
                        {joinParts(
                            formatDate(d.signedUpAt),
                            d.signInMethods.length > 0 ? d.signInMethods.map(m => SIGN_IN_NAMES[m]).join(', ') : 'no sign-in method',
                        )}
                    </Row>

                    <Row icon={Clock} label="Last Active">
                        {d.lastActiveAt ? formatDateTime(d.lastActiveAt) : <Muted>No sign-in or log recorded</Muted>}
                    </Row>

                    <Row icon={Ruler} label="Profile">
                        {d.profile
                            ? <Lines lines={profileLines(d.profile)} empty="No body details" />
                            : <Muted>{d.onboarding?.isComplete ? 'No onboarding answers saved' : 'Onboarding not finished'}</Muted>}
                    </Row>

                    {d.profile && (
                        <Row icon={Target} label="Goals">
                            <Lines lines={goalLines(d.profile)} empty="No goals answered" />
                        </Row>
                    )}

                    <Row icon={Crown} label="Subscription">
                        <div>{subscriptionText(d.subscription)}</div>
                        {d.subscription.latestPayment && <div>{latestPaymentText(d.subscription.latestPayment)}</div>}
                    </Row>

                    <Row icon={Utensils} label="Diet Plan">
                        {d.activeDietPlan
                            ? joinParts(
                                d.activeDietPlan.name ?? 'Unnamed plan',
                                `day ${d.activeDietPlan.currentDay}${d.activeDietPlan.duration ? ` of ${d.activeDietPlan.duration}` : ''}`,
                                `since ${formatDate(d.activeDietPlan.startedAt)}`,
                                d.activeDietPlan.pausedAt && 'paused',
                            )
                            : <Muted>No active diet plan</Muted>}
                    </Row>

                    <Row icon={Dumbbell} label="Exercise Plan">
                        {d.activeExercisePlan
                            ? joinParts(
                                d.activeExercisePlan.name,
                                `week ${d.activeExercisePlan.currentWeek}${d.activeExercisePlan.durationWeeks ? ` of ${d.activeExercisePlan.durationWeeks}` : ''}`,
                                `since ${formatDate(d.activeExercisePlan.startedAt)}`,
                                d.activeExercisePlan.pausedAt && 'paused',
                            )
                            : <Muted>No active exercise plan</Muted>}
                    </Row>

                    <Row icon={Gift} label="Referral">
                        {d.referral.usedCode || d.referral.ownCodes.length > 0
                            ? <Lines
                                lines={[
                                    d.referral.usedCode ? `Used code ${d.referral.usedCode}` : '',
                                    ...d.referral.ownCodes.map(c => `Own code ${c.code} (${c.currentUses}/${c.maxUses} uses${c.isActive ? '' : ', off'})`),
                                ].filter(Boolean)}
                                empty=""
                            />
                            : <Muted>No referral code</Muted>}
                    </Row>

                    <Row icon={Activity} label={`Last ${d.activity.days} Days`}>
                        {ACTIVITY_LABELS.some(([key]) => d.activity[key] > 0) ? (
                            <div className="flex flex-wrap gap-1.5 mt-1">
                                {ACTIVITY_LABELS.filter(([key]) => d.activity[key] > 0).map(([key, label]) => (
                                    <span key={key} className="rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                                        {label} <span className="font-semibold">{d.activity[key]}</span>
                                    </span>
                                ))}
                            </div>
                        ) : <Muted>Nothing logged</Muted>}
                        {d.activity.challenges > 0 && <div className="mt-1">Challenges joined: {d.activity.challenges}</div>}
                    </Row>
                </>
            )}

            <Row icon={User} label="User ID">
                <span className="font-mono">{userId}</span>
            </Row>

        </div>
    );
};

export default UserDetailsBody;
