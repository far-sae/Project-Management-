// "Attach a folder": next to every place that attaches files. The person
// chooses a folder, and every file in it (and in the folders inside it) is
// handed to the same code that takes chosen files, so each place keeps its own
// rules about size, kind and how many.
import React, { useRef } from 'react';
import { FolderUp } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { asFileList, folderFilesOf, folderNotice } from '@/lib/folderFiles';

interface FolderPickButtonProps {
  /** The files of the chosen folder: as a list of files, and as the list a file box gives. */
  onFiles: (files: File[], list: FileList) => void;
  disabled?: boolean;
  /** What the button is called (also read out). */
  label?: string;
  /** Show the words next to the icon. Icon alone when false. */
  showLabel?: boolean;
  variant?: React.ComponentProps<typeof Button>['variant'];
  size?: React.ComponentProps<typeof Button>['size'];
  className?: string;
}

export const FolderPickButton: React.FC<FolderPickButtonProps> = ({
  onFiles, disabled, label = 'Attach a folder', showLabel = false, variant = 'ghost', size = 'icon', className,
}) => {
  const input = useRef<HTMLInputElement>(null);
  // The browsers' own way to ask for a folder in a file box. React does not know these attributes by name.
  const folder = { webkitdirectory: '', directory: '' } as unknown as React.InputHTMLAttributes<HTMLInputElement>;

  return (
    <>
      <input
        ref={input} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden disabled={disabled} {...folder}
        onChange={(e) => {
          const taken = folderFilesOf(e.target.files);
          e.target.value = '';
          const notice = folderNotice(taken);
          if (notice) toast.message(notice);
          if (taken.files.length > 0) onFiles(taken.files, asFileList(taken.files));
        }}
      />
      <Button
        type="button" variant={variant} size={showLabel ? (size === 'icon' ? 'sm' : size) : size} disabled={disabled}
        aria-label={label} title={`${label}: every file in the folder is attached`}
        className={cn(!showLabel && 'h-8 w-8 shrink-0', className)}
        onClick={() => input.current?.click()}
      >
        <FolderUp aria-hidden className="h-4 w-4" />
        {showLabel && label}
      </Button>
    </>
  );
};

export default FolderPickButton;
