import { create } from 'zustand';

interface Question {
    title: string;
    description: string;
    /** The button that says yes. */
    action: string;
    /** Nothing is lost by saying yes, so the button isn't red. */
    safe?: boolean;
}

interface ConfirmState {
    open: boolean;
    question: Question | null;
    answer: (yes: boolean) => void;
}

/** What <ConfirmDialog /> shows. The question stays set while the dialog fades out. */
export const useConfirmStore = create<ConfirmState>(() => ({ open: false, question: null, answer: () => undefined }));

/** Like window.confirm, in the panel's own style: true when the admin agrees. */
export const confirmDialog = (question: Question) =>
    new Promise<boolean>((resolve) => {
        useConfirmStore.getState().answer(false);
        useConfirmStore.setState({
            open: true,
            question,
            answer: (yes) => {
                useConfirmStore.setState({ open: false });
                resolve(yes);
            },
        });
    });
