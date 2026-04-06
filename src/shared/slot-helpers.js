/**
 * SLOT HELPERS
 * Funciones puras para formatear y agrupar slots del calendario.
 * Extraídas de atempo.js — sin efectos secundarios, sin dependencias externas.
 */

export function formatSlotReadable(iso) {
    const date = new Date(iso);
    return date.toLocaleString('es-MX', {
        timeZone: 'America/Mexico_City',
        weekday: 'long', day: 'numeric', month: 'long',
        hour: '2-digit', minute: '2-digit', hour12: true
    });
}

export function buildSlotList(slotsData) {
    if (!slotsData) return [];
    const raw = [];
    for (const [, dayData] of Object.entries(slotsData)) {
        if (dayData && Array.isArray(dayData.slots)) {
            for (const iso of dayData.slots) raw.push(iso);
        }
    }
    raw.sort((a, b) => new Date(a) - new Date(b));
    return raw;
}

export function getWeekLabel(weekStart, weekIndex) {
    if (weekIndex === 0) return 'esta semana';
    if (weekIndex === 1) return 'la próxima semana';
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    const month = weekStart.toLocaleString('es-MX', { month: 'long', timeZone: 'America/Mexico_City' });
    return `la semana del ${weekStart.getDate()} al ${weekEnd.getDate()} de ${month}`;
}

export function groupSlotsByWeek(slotsData) {
    const rawIsos = buildSlotList(slotsData);
    const now = new Date();
    const maxDate = new Date(now);
    maxDate.setDate(now.getDate() + 30);

    const dayOfWeek = now.getDay();
    const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - daysFromMonday);
    weekStart.setHours(0, 0, 0, 0);

    const weeks = [];
    for (let w = 0; w < 4; w++) {
        const wStart = new Date(weekStart);
        wStart.setDate(weekStart.getDate() + w * 7);
        if (wStart > maxDate) break;

        const wEnd = new Date(wStart);
        wEnd.setDate(wStart.getDate() + 6);
        wEnd.setHours(23, 59, 59, 999);
        const effectiveEnd = wEnd < maxDate ? wEnd : maxDate;

        const weekSlots = rawIsos
            .filter(iso => { const d = new Date(iso); return d >= now && d <= effectiveEnd; })
            .map(iso => {
                const d = new Date(iso);
                const dateStr = d.toLocaleString('es-MX', {
                    timeZone: 'America/Mexico_City',
                    year: 'numeric', month: '2-digit', day: '2-digit'
                }).replace(/\//g, '-');
                const timeStr = d.toLocaleString('es-MX', {
                    timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit', hour12: false
                });
                const hour = parseInt(d.toLocaleString('es-MX', {
                    timeZone: 'America/Mexico_City', hour: '2-digit', hour12: false
                }));
                return {
                    id: `W${w + 1}_${dateStr}_${timeStr}`,
                    fecha: formatSlotReadable(iso),
                    iso, date: d, hour, dateStr, timeStr
                };
            });

        weeks.push({
            weekNum: w + 1,
            label: getWeekLabel(wStart, w),
            startDate: wStart,
            endDate: effectiveEnd,
            slots: weekSlots,
            isEmpty: weekSlots.length === 0
        });
    }
    return weeks;
}

export function groupSlots(slotsData) {
    const all = buildSlotList(slotsData).map((iso, index) => ({
        id: `SLOT_${index + 1}`, fecha: formatSlotReadable(iso), iso
    }));
    const now = new Date();
    const dayOfWeek = now.getDay();
    const daysToSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    const endOfWeek = new Date(now);
    endOfWeek.setDate(now.getDate() + daysToSunday);
    endOfWeek.setHours(23, 59, 59, 999);
    return {
        thisWeek: all.filter(s => new Date(s.iso) <= endOfWeek).map(s => s.iso),
        rest: all.filter(s => new Date(s.iso) > endOfWeek).map(s => s.iso),
        all
    };
}

export function formatSlotsForAI(slots, max = 40) {
    if (!slots || slots.length === 0) return '(sin disponibilidad)';
    const byDay = {};
    slots.slice(0, max).forEach(s => {
        const dayInfo = s.fecha.split(',')[0];
        if (!byDay[dayInfo]) byDay[dayInfo] = [];
        byDay[dayInfo].push(s);
    });
    const result = [];
    for (const [day, daySlots] of Object.entries(byDay)) {
        result.push(`${day}:`);
        daySlots.forEach(s => result.push(`  [${s.id}] ${s.timeStr}`));
    }
    return result.join('\n');
}

export function findSlotById(weeks, slotId) {
    for (const week of weeks) {
        const found = week.slots.find(s => s.id === slotId);
        if (found) return found;
    }
    return null;
}