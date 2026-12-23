import { useEffect } from 'react';
import { confirmDialog } from '@/lib/confirmDialog';

// Sections are switched by state, not routes, so the sidebar asks this flag before it unmounts one.
let unsaved = false;

/** True when nothing would be lost, or the admin agrees to lose it. */
export const confirmLeave = async (): Promise<boolean> => {
    if (!unsaved) return true;
    const leave = await confirmDialog({
        title: 'Leave without saving?',
        description: 'You have unsaved changes. They will be lost.',
        action: 'Leave without saving',
    });
    if (!leave) return false;
    unsaved = false;
    return true;
};

/** While `dirty`, closing the tab, the sidebar and `confirmLeave` ask first. */
export const useUnsavedChanges = (dirty: boolean) => {
    useEffect(() => {
        if (!dirty) return;
        unsaved = true;
        const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
        window.addEventListener('beforeunload', warn);
        return () => {
            unsaved = false;
            window.removeEventListener('beforeunload', warn);
        };
    }, [dirty]);
};
