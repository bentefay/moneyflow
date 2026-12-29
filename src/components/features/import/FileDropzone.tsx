"use client";

/**
 * File Dropzone
 *
 * Drag-and-drop file upload component for CSV/OFX import.
 */

import { ArrowRight, FileSpreadsheet, TableProperties } from "lucide-react";
import { useCallback, useRef, useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import {
    ACCEPTED_IMPORT_EXTENSIONS,
    type ImportFileValidationError,
    validateImportFiles
} from "@/lib/import/file-validation";
import { cn } from "@/lib/utils";

import { ImportDropTarget } from "./ImportDropTarget";

/**
 * Accepted file types for import.
 */
export const ACCEPTED_FILE_TYPES = {
    "text/csv": [".csv"],
    "application/vnd.ms-excel": [".csv"],
    "application/x-ofx": [".ofx", ".qfx"],
    "text/plain": [".ofx", ".qfx"]
};

export const ACCEPTED_EXTENSIONS = ACCEPTED_IMPORT_EXTENSIONS;

export interface FileDropzoneProps {
    /** Callback when file is selected */
    onFileSelect: (file: File) => void;
    /** Callback on validation error */
    onError?: (error: string) => void;
    /** Whether the dropzone is disabled */
    disabled?: boolean;
    /** Additional CSS classes */
    className?: string;
    /** Currently selected file (for controlled mode) */
    selectedFile?: File | null;
}

/**
 * File dropzone component.
 */
export function FileDropzone({
    onFileSelect,
    onError,
    disabled = false,
    className,
    selectedFile
}: FileDropzoneProps) {
    const [validationError, setValidationError] = useState<ImportFileValidationError | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    const handleValidationError = useCallback(
        (error: ImportFileValidationError | null) => {
            setValidationError(error);
            if (error) onError?.(error.message);
        },
        [onError]
    );

    const handleFile = useCallback(
        (file: File) => {
            handleValidationError(null);
            onFileSelect(file);
        },
        [handleValidationError, onFileSelect]
    );

    const handleClick = useCallback(() => {
        if (!disabled) {
            inputRef.current?.click();
        }
    }, [disabled]);

    const handleInputChange = useCallback(
        async (event: React.ChangeEvent<HTMLInputElement>) => {
            const files = Array.from(event.target.files ?? []);
            // Reset input to allow selecting the same file again
            event.target.value = "";
            const result = await validateImportFiles(files);
            if (!result.ok) {
                handleValidationError(result.error);
                return;
            }
            handleFile(result.file);
        },
        [handleFile, handleValidationError]
    );

    return (
        <ImportDropTarget
            ariaLabel="Import bank statement file"
            className={cn(
                disabled && "cursor-not-allowed opacity-50",
                selectedFile && "border-solid border-green-500/50 bg-green-50 dark:bg-green-950/20",
                className
            )}
            disabled={disabled}
            onFileAccepted={handleFile}
            onValidationError={handleValidationError}
            testId="file-dropzone"
            validationError={validationError}
        >
            <input
                ref={inputRef}
                type="file"
                accept={ACCEPTED_EXTENSIONS.join(",")}
                onChange={handleInputChange}
                className="hidden"
                disabled={disabled}
            />

            <StatementPicker
                label="Choose a CSV, OFX, or QFX file"
                onClick={handleClick}
                disabled={disabled}
                selectedFile={selectedFile}
            />
        </ImportDropTarget>
    );
}

export function StatementPicker({
    label,
    onClick,
    disabled,
    selectedFile,
    ref
}: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    selectedFile?: File | null;
    ref?: React.Ref<HTMLButtonElement>;
}) {
    return (
        <button
            type="button"
            ref={ref}
            disabled={disabled}
            aria-label={label}
            className="bg-card hover:bg-accent/50 focus-visible:ring-ring flex min-h-60 w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors hover:border-violet-400 focus-visible:ring-2 disabled:cursor-not-allowed"
            onClick={onClick}
        >
            <span aria-hidden="true" className="mb-2 flex items-center gap-3">
                <FileSpreadsheet className="size-12 -rotate-6 rounded-xl bg-violet-100 p-2.5 text-violet-700 dark:bg-violet-950 dark:text-violet-300" />
                <ArrowRight className="text-muted-foreground size-5" />
                <TableProperties className="size-12 rounded-xl bg-cyan-100 p-2.5 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300" />
            </span>
            {selectedFile ? (
                <span className="max-w-full text-sm wrap-anywhere">
                    {selectedFile.name} · {(selectedFile.size / 1024).toFixed(1)} KB
                </span>
            ) : (
                <span className="font-medium">Drop a bank statement here</span>
            )}
            <span className="text-muted-foreground text-sm">CSV, OFX or QFX · Up to 10 MiB</span>
            <span
                className={cn(buttonVariants({ variant: "brand" }), "max-w-full whitespace-normal")}
            >
                {selectedFile ? "Change file" : label}
            </span>
        </button>
    );
}
