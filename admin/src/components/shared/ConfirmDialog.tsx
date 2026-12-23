import React, { useRef } from 'react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { buttonVariants } from '@/components/ui/button';
import { useConfirmStore } from '@/lib/confirmDialog';

/** Shows the questions asked with confirmDialog(). Rendered once, in App. */
export const ConfirmDialog: React.FC = () => {
    const { open, question, answer } = useConfirmStore();
    const opener = useRef<Element | null>(null);

    return (
        <AlertDialog open={open} onOpenChange={(next) => !next && answer(false)}>
            <AlertDialogContent
                className="rounded-2xl bg-white"
                onOpenAutoFocus={() => { opener.current = document.activeElement; }}
                // Radix gives focus back to its own trigger button, and there is none here.
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    if (opener.current instanceof HTMLElement) opener.current.focus();
                }}
            >
                <AlertDialogHeader>
                    <AlertDialogTitle className="text-gray-900 break-words">{question?.title}</AlertDialogTitle>
                    <AlertDialogDescription className="text-gray-600 break-words whitespace-pre-line max-h-[60vh] overflow-y-auto">{question?.description}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => answer(true)} className={buttonVariants({ variant: question?.safe ? 'default' : 'destructive' })}>
                        {question?.action}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
};
