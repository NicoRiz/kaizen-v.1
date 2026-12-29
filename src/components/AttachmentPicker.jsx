import { useRef } from "react";

export default function AttachmentPicker({ attachments, onChange, disabled, clearable, hint = "Puoi selezionare file di qualsiasi tipo." }) {
  const input = useRef(null);
  return (
    <>
      <label className="attachment-picker">
        Allegati
        <input
          ref={input}
          disabled={disabled}
          multiple
          onChange={(event) => onChange(Array.from(event.target.files || []))}
          type="file"
        />
        <span>{hint}</span>
        {attachments.length > 0 && (
          <ul>
            {attachments.map((file, index) => <li key={index}>{file.name}</li>)}
          </ul>
        )}
      </label>
      {clearable && attachments.length > 0 && (
        <button className="clear-files" type="button" onClick={() => {
          input.current.value = "";
          onChange([]);
        }}>Rimuovi selezione</button>
      )}
    </>
  );
}
