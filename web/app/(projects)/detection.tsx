export function DetectionChoice({ value, choose }: { value?: boolean; choose: (on: boolean) => void }) {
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
    </fieldset>
  );
}
