/** Delivery companies first, then our own drivers (Settings → Delivery people). */
export function DeliveryPeopleOptions({
  people,
}: {
  people: { id: string; name: string; kind: 'IN_HOUSE' | 'COMPANY'; phone?: string | null }[];
}) {
  const companies = people.filter((p) => p.kind === 'COMPANY');
  const drivers = people.filter((p) => p.kind === 'IN_HOUSE');
  return (
    <>
      {companies.length > 0 && (
        <optgroup label="Delivery companies">
          {companies.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </optgroup>
      )}
      {drivers.length > 0 && (
        <optgroup label="Our drivers">
          {drivers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}
