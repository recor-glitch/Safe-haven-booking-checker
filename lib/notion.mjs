export const DEFAULT_NOTION_DB_ID = "34e173006daf81d38d92c53194799ead";

export const textOf = (prop) => {
  if (!prop) return "";
  switch (prop.type) {
    case "title": return prop.title?.map(t => t.plain_text).join("") || "Untitled";
    case "rich_text": return prop.rich_text?.map(t => t.plain_text).join("") || "";
    case "select": return prop.select?.name || "";
    case "status": return prop.status?.name || "";
    case "multi_select": return prop.multi_select?.map(s => s.name).join(", ") || "";
    case "url": return prop.url || "";
    case "number": return String(prop.number ?? "");
    case "formula":
      if (prop.formula?.type === "number") return String(prop.formula.number ?? "");
      if (prop.formula?.type === "string") return prop.formula.string || "";
      return "";
    case "rollup":
      if (prop.rollup?.type === "number") return String(prop.rollup.number ?? "");
      if (prop.rollup?.type === "array") return prop.rollup.array?.map(textOf).filter(Boolean).join(", ") || "";
      return "";
    case "phone_number": return prop.phone_number || "";
    case "email": return prop.email || "";
    default: return "";
  }
};

const normalizePropertyName = (name) =>
  name.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function getBookingCreateFields(properties, mapping = {}) {
  const entries = Object.entries(properties || {});
  const findByNames = (...names) => {
    const normalizedNames = names.map(normalizePropertyName);
    return entries.find(([name]) => normalizedNames.includes(normalizePropertyName(name)))?.[0] || "";
  };
  const guestName = findByNames("Guest Name", "Name") ||
    entries.find(([name, property]) =>
      name !== mapping.room &&
      property.type === "title"
    )?.[0] || "";

  return {
    room: mapping.room || findByNames("Room", "Rooms"),
    checkIn: mapping.checkIn || findByNames("Check-in", "Check in"),
    checkOut: mapping.checkOut || findByNames("Check-out", "Check out"),
    guestName,
    totalAmount: findByNames("Room Price", "Total Amount", "Total Price"),
    amountPaid: findByNames("Amount Paid"),
    pendingAmount: mapping.pendingAmount || findByNames("Pending Amount"),
    date: findByNames("Date"),
    confirmation: findByNames("Confirmation #"),
    paymentStatus: findByNames("Payment Status"),
    bookingSource: findByNames("Refered"),
    audit: findByNames("Audit"),
  };
}

function toNotionPropertyValue(propertySchema, value, propertyName) {
  switch (propertySchema.type) {
    case "title":
      return { title: [{ text: { content: String(value) } }] };
    case "rich_text":
      return { rich_text: [{ text: { content: String(value) } }] };
    case "date":
      return { date: { start: String(value) } };
    case "number": {
      const number = Number(value);
      if (!Number.isFinite(number)) throw new Error("Amounts must be valid numbers.");
      return { number };
    }
    case "select":
      assertNotionOption(propertySchema, value, propertyName);
      return { select: { name: String(value) } };
    case "status":
      assertNotionOption(propertySchema, value, propertyName);
      return { status: { name: String(value) } };
    case "multi_select":
      assertNotionOption(propertySchema, value, propertyName);
      return { multi_select: [{ name: String(value) }] };
    case "checkbox":
      if (typeof value !== "boolean") {
        throw new Error(`The "${propertyName}" property requires a boolean value.`);
      }
      return { checkbox: value };
    default:
      throw new Error(`The "${propertyName}" property type cannot be set when creating a booking.`);
  }
}

function assertNotionOption(propertySchema, value, propertyName) {
  const options = propertySchema[propertySchema.type]?.options;
  if (Array.isArray(options) && options.length && !options.some(option => option.name === String(value))) {
    throw new Error(`Choose an available option for "${propertyName}".`);
  }
}

export function buildBookingPageProperties(schemaProperties, mapping, booking, today) {
  const fields = getBookingCreateFields(schemaProperties, mapping);
  const properties = {};

  const setProperty = (name, value, required = false) => {
    if (!name || !schemaProperties?.[name]) {
      if (required) throw new Error(`The required booking property "${name || "unknown"}" was not found in the database schema.`);
      return;
    }
    if (value === undefined || value === null || value === "") {
      if (required) throw new Error(`"${name}" is required.`);
      return;
    }
    properties[name] = toNotionPropertyValue(schemaProperties[name], value, name);
  };

  setProperty(fields.room, booking.room, true);
  setProperty(fields.checkIn, booking.checkIn, true);
  setProperty(fields.checkOut, booking.checkOut, true);
  setProperty(fields.guestName, booking.guestName, true);
  const titleProperty = Object.entries(schemaProperties || {})
    .find(([name, property]) => property.type === "title" && name !== fields.guestName)?.[0];
  setProperty(titleProperty, booking.guestName);
  if (!fields.totalAmount) {
    throw new Error('The "Room Price" or total amount property was not found in the database schema.');
  }
  const totalAmountType = schemaProperties[fields.totalAmount].type;
  setProperty(fields.totalAmount, booking.totalAmount, ["number", "rich_text"].includes(totalAmountType));
  setProperty(fields.amountPaid, booking.amountPaid);
  setProperty(fields.pendingAmount, booking.pendingAmount);

  setProperty(fields.date, today, true);
  setProperty(fields.confirmation, "Confirmed", true);
  setProperty(fields.paymentStatus, "Inquiry", true);
  setProperty(fields.bookingSource, booking.referedBy, true);
  setProperty(fields.audit, "Un-Audited", true);

  return properties;
}

const referredPropertyPattern = /\brefer{1,2}ed\b/i;
const bookingSourcePropertyPattern = /(?:\b(?:booking|reservation)\b.*\b(?:source|channel|platform|via|type|origin)\b|\b(?:source|channel|platform|ota|origin)\b|\b(?:booked|reserved)\s+via\b)/i;
const nonSourcePropertyPattern = /\b(?:room|guest|name|customer|client|check.?in|check.?out|date|amount|balance|pending|status|confirmation|phone|email)\b/i;

export function getBookingSourceProperty(propertyNames) {
  return propertyNames.find(name => referredPropertyPattern.test(name)) ||
    propertyNames.find(name => bookingSourcePropertyPattern.test(name)) || "";
}

export function isAirbnbSource(source) {
  return /\bair\s*(?:bnb|b\s*&\s*b)\b/i.test(source);
}

export function getBookingSource(properties, mappedProperty = "") {
  const mappedSource = textOf(properties?.[mappedProperty]).trim();
  if (isAirbnbSource(mappedSource)) return mappedSource;

  const entries = Object.entries(properties || {});
  const namedAirbnbSource = entries.find(([name, prop]) =>
    (referredPropertyPattern.test(name) || bookingSourcePropertyPattern.test(name)) &&
    isAirbnbSource(textOf(prop).trim())
  );
  if (namedAirbnbSource) return textOf(namedAirbnbSource[1]).trim();

  if (mappedSource) return mappedSource;

  const namedSource = entries.find(([name, prop]) =>
    (referredPropertyPattern.test(name) || bookingSourcePropertyPattern.test(name)) && textOf(prop).trim()
  );
  if (namedSource) return textOf(namedSource[1]).trim();

  const airbnbSource = entries.find(([name, prop]) =>
    !nonSourcePropertyPattern.test(name) && isAirbnbSource(textOf(prop).trim())
  );
  return airbnbSource ? textOf(airbnbSource[1]).trim() : "";
}

export function getPendingPaymentLabel(amount, bookingSource) {
  return isAirbnbSource(bookingSource) ? "Airbnb" : amount;
}

export function getRoomNames(propertySchema, pages, propertyName) {
  const rooms = new Set();
  const addRoom = (name) => {
    if (name && name.trim() && name !== "Untitled") rooms.add(name.trim());
  };

  if (propertySchema?.type === "select" || propertySchema?.type === "multi_select") {
    propertySchema[propertySchema.type]?.options?.forEach(option => addRoom(option.name));
  }

  for (const page of pages) {
    const prop = page.properties[propertyName];
    if (prop?.type === "multi_select") {
      prop.multi_select?.forEach(option => addRoom(option.name));
    } else {
      addRoom(textOf(prop));
    }
  }

  return [...rooms].filter(roomName => !/^room\s+4(?![a-z0-9])/i.test(roomName)).sort();
}

export function getPropertyRooms(rooms, property) {
  return rooms.filter(room => {
    const isLachitNagar = /^room\s+[123](?![a-z0-9])/i.test(room);
    return property === "lachit-nagar" ? isLachitNagar : !isLachitNagar;
  });
}

export function getBookingQueryOptions(properties, mapping, selectedDate, nextDate) {
  const guestProperty = Object.keys(properties || {}).find(name => {
    const lowerName = name.toLowerCase();
    return name !== mapping.room &&
      (lowerName.includes("guest") || lowerName.includes("name") ||
        lowerName.includes("customer") || lowerName.includes("client") ||
        lowerName.includes("title"));
  });
  const propertyNames = new Set([
    mapping.room,
    mapping.checkIn,
    mapping.checkOut,
    mapping.status,
    mapping.pendingAmount,
    mapping.bookingSource,
    guestProperty
  ].filter(Boolean));

  // Keep the existing broad source fallback when no source property is mapped.
  if (!mapping.bookingSource) {
    Object.keys(properties || {}).forEach(name => propertyNames.add(name));
  }

  const filterProperties = [...propertyNames]
    .map(name => properties?.[name]?.id)
    .filter(Boolean);

  const options = { page_size: 100, filterProperties };
  const hasSeparateCheckout = mapping.checkOut &&
    mapping.checkOut !== mapping.checkIn &&
    properties?.[mapping.checkIn]?.type === "date" &&
    properties?.[mapping.checkOut]?.type === "date";
  if (hasSeparateCheckout) {
    options.filter = {
      and: [
        {
          property: mapping.checkIn,
          date: { on_or_before: nextDate }
        },
        {
          property: mapping.checkOut,
          date: { after: selectedDate }
        }
      ]
    };
  }

  return options;
}
