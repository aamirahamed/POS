import { FC, useMemo } from 'react';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useLifeMapStore } from '@/store/useLifeMapStore';
import { TaskItem } from '../taskSelectors';
import { useTaskActions } from '../useTasks';

// Pick a milestone (searchable by domain, project or milestone name) to move a task to
export const MoveTaskDialog: FC<{ item: TaskItem | null; onClose: () => void }> = ({ item, onClose }) => {
    const nodes = useLifeMapStore(s => s.nodes);
    const { move } = useTaskActions();

    const groups = useMemo(() => {
        const byId = new Map(nodes.map(n => [n.id, n]));
        const out = new Map<string, { id: string; label: string; path: string }[]>();
        for (const m of nodes.filter(n => n.type === 'milestone')) {
            const p = byId.get(m.data.parentId ?? '');
            const d = p ? byId.get(p.data.parentId ?? '') : undefined;
            const group = `${d?.data.label ?? ''} › ${p?.data.label ?? ''}`;
            out.set(group, [...(out.get(group) ?? []), { id: m.id, label: m.data.label, path: `${group} › ${m.data.label}` }]);
        }
        return [...out.entries()].sort(([a], [b]) => a.localeCompare(b));
    }, [nodes]);

    return (
        <Dialog open={!!item} onOpenChange={open => !open && onClose()}>
            <DialogContent className="p-0 overflow-hidden max-w-lg">
                <DialogHeader className="px-4 pt-4">
                    <DialogTitle>Move task</DialogTitle>
                    <DialogDescription className="truncate">{item?.task.text}</DialogDescription>
                </DialogHeader>
                <Command>
                    <CommandInput placeholder="Search milestones, projects, domains…" />
                    <CommandList className="max-h-80">
                        <CommandEmpty>No milestone matches. Ask Sam to create one.</CommandEmpty>
                        {groups.map(([group, milestones]) => (
                            <CommandGroup key={group} heading={group}>
                                {milestones.map(m => (
                                    <CommandItem
                                        key={m.id}
                                        value={m.path}
                                        disabled={m.id === item?.milestoneId}
                                        onSelect={() => { if (item) move(item.task, m.id); onClose(); }}
                                    >
                                        {m.label}{m.id === item?.milestoneId ? ' (current)' : ''}
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        ))}
                    </CommandList>
                </Command>
            </DialogContent>
        </Dialog>
    );
};
