import { useLifeMapStore } from "@/store/useLifeMapStore";
import { useFinanceStore } from "@/store/useFinanceStore";
import { useProfileStore } from "@/store/useProfileStore";
import { supabase } from "@/lib/supabase";
import { melbourneToday } from "@/services/tasksService";

export interface UnifiedContext {
    markdown: string;
    metrics: {
        totalLiquidity: number;
        avgMonthlySpending: number;
        financialRunwayMonths: number;
    };
}

export async function compileUnifiedContext(): Promise<UnifiedContext> {
    // 1. Static Strategy Memo — stored privately as the `strategy_memo` profile fact
    if (Object.keys(useProfileStore.getState().facts).length === 0) {
        await useProfileStore.getState().loadFacts();
    }
    const { facts } = useProfileStore.getState();
    const mentorMemo = typeof facts.strategy_memo === 'string' ? facts.strategy_memo : "";

    // 2. Dynamic Cloud Memory (From mentor store / DB)
    let cloudMemory = "";
    try {
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
            const { data } = await supabase
                .from('mentor_profile_memory')
                .select('content')
                .eq('user_id', user.id)
                .maybeSingle();
            if (data) {
                cloudMemory = data.content;
            }
        }
    } catch (e) {
        console.warn("Could not load cloud profile memory", e);
    }

    // 3. Life Map Tree Structure
    const { nodes } = useLifeMapStore.getState();
    const today = melbourneToday();
    const outlineText = nodes.map(n => {
        const parent = n.data?.parentId ? ` (parent ID: "${n.data.parentId}")` : '';
        let extra = '';
        if (n.data?.resources && n.data.resources.length > 0) {
            extra += `\n    - Resources: ${n.data.resources.map(r => `[${r.title}](${r.url})`).join(', ')}`;
        }
        if (n.data?.canvases && n.data.canvases.length > 0) {
            extra += `\n    - Canvases: ${n.data.canvases.map(c => c.title).join(', ')}`;
        }
        if (n.data?.tasks && n.data.tasks.length > 0) {
            // IDs and dates so Sam can update a specific task (update_task) and see what's due
            extra += `\n    - Tasks:\n${n.data.tasks.map(t => {
                const bits = [t.status ?? (t.completed ? 'done' : 'not_started'), t.dueOn ? `due ${t.dueOn}` : '', t.todayOn === today ? 'on today' : '', t.priority ? `${t.priority} priority` : ''].filter(Boolean);
                return `      - [task ID "${t.id}"] ${t.text} (${bits.join(', ')})`;
            }).join('\n')}`;
        }
        return `- [${n.type.toUpperCase()}] ID: "${n.id}", Label: "${n.data?.label}"${parent}${extra}`;
    }).join('\n');

    // 4. Structured Facts (the strategy memo is rendered separately above)
    const otherFacts = Object.entries(facts).filter(([k]) => k !== 'strategy_memo');
    const factsText = otherFacts.length > 0 
        ? otherFacts.map(([k, v]) => `- **${k}**: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n')
        : "No structured profile facts registered.";

    // 5. Finance Metrics (Liquidity, Spending, Runway)
    const { bankAccounts, transactions } = useFinanceStore.getState();
    
    // Total Liquidity
    const totalLiquidity = bankAccounts.reduce((acc, account) => acc + (account.balance || 0), 0);

    // Average Monthly Spending (debit transactions over the log duration)
    // Filter debit transactions (amount < 0 and is not a transfer to savings)
    const spendingTx = transactions.filter(t => t.amount < 0);
    
    let avgMonthlySpending = 0;
    let financialRunwayMonths = 999; // Default to a safe large number if no spending

    if (spendingTx.length > 0) {
        // Find date range
        const dates = spendingTx.map(t => new Date(t.date).getTime());
        const maxDate = Math.max(...dates);
        const minDate = Math.min(...dates);
        const durationDays = Math.max(1, (maxDate - minDate) / (1000 * 60 * 60 * 24));
        
        const totalSpending = Math.abs(spendingTx.reduce((acc, t) => acc + t.amount, 0));
        const dailySpending = totalSpending / durationDays;
        avgMonthlySpending = dailySpending * 30.4; // Average days per month

        if (avgMonthlySpending > 0) {
            financialRunwayMonths = totalLiquidity / avgMonthlySpending;
        }
    }

    const { focusedProjectId } = useLifeMapStore.getState();
    const focusedProject = focusedProjectId ? nodes.find(n => n.id === focusedProjectId) : null;
    const focusContextString = focusedProject 
        ? `\n> [!IMPORTANT]\n> CURRENT CONTEXT: The user is currently in **FOCUS MODE** on Project: "${focusedProject.data.label}" (ID: "${focusedProject.id}"). Unless explicitly stated otherwise, assume all tasks, milestones, and questions relate to this project.\n`
        : "";

    // Render markdown block
    const markdown = `
# AAMIR'S PROFILE CONTEXT (UNIFIED BRAN STATE)
${focusContextString}
## 1. STRATEGIC MEMO
${mentorMemo || "No static strategy memo configured."}

## 2. DYNAMIC MEMORY
${cloudMemory || "No dynamic profile memory registered."}

## 3. STRUCTURED LIFE FACTS
${factsText}

## 4. FINANCIAL RUNWAY AUDIT
- **Total Cash Liquidity**: $${totalLiquidity.toFixed(2)} AUD
- **Average Monthly Burn Rate**: $${avgMonthlySpending.toFixed(2)} AUD/month
- **Estimated Runway Capacity**: ${financialRunwayMonths === 999 ? "Unlimited/No spending log" : `${financialRunwayMonths.toFixed(1)} months`}

## 5. ACTIVE LIFE MAP OUTLINE
Today in Melbourne: ${today} (${new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', weekday: 'long' }).format(new Date())}). Work out relative dates ("Friday", "next week") from this.
${outlineText || "No active projects or milestones in life map."}
`;

    return {
        markdown,
        metrics: {
            totalLiquidity,
            avgMonthlySpending,
            financialRunwayMonths
        }
    };
}
