export function DetectionChoice({
  value,
  choose,
  react,
  chooseReact,
}: {
  value?: boolean;
  choose: (on: boolean) => void;
  react: boolean;
  chooseReact: (on: boolean) => void;
}) {
  return (
    <fieldset className="stack rounded-lg border border-edge p-4">
      <legend>Catch conflicts with teammates?</legend>
      <label className="flex items-start gap-3">
        <input
          type="radio"
          name="detection"
          className="mt-1 !w-auto shrink-0"
          checked={value === true}
          onChange={() => {
            choose(true);
          }}
        />
        Yes, compare our APIs and tables · recommended
      </label>
      <small>
        Shares route, table and field names from files your agent edits, and starts a step for unclaimed edits. Source
        and values stay on your computer.
      </small>
      <label className="flex items-start gap-3">
        <input
          type="radio"
          name="detection"
          className="mt-1 !w-auto shrink-0"
          checked={value === false}
          onChange={() => {
            choose(false);
          }}
        />
        No, only warn about the same file
      </label>
      <label className="flex items-start gap-3 border-t border-edge pt-4">
        <input
          type="checkbox"
          className="mt-1 !w-auto shrink-0"
          checked={react}
          onChange={(e) => {
            chooseReact(e.target.checked);
          }}
        />
        Also compare React props
      </label>
      <small>
        Shares component and prop names, basic types and locations from saved TSX files, so a renamed prop warns the
        teammate who uses it. Source, values and drafts stay on your computer.
      </small>
    </fieldset>
  );
}
