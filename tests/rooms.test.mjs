import assert from "node:assert/strict";
import test from "node:test";
import { buildBookingPageProperties, getBookingQueryOptions, getBookingSource, getBookingSourceProperty, getPendingPaymentLabel, getPropertyRooms, getRoomNames, isAirbnbSource } from "../lib/notion.mjs";

test("builds an overlap query with only the mapped booking properties", () => {
  const properties = {
    Room: { id: "room-id", type: "select" },
    "Check-in": { id: "check-in-id", type: "date" },
    "Check-out": { id: "check-out-id", type: "date" },
    Status: { id: "status-id", type: "select" },
    "Guest name": { id: "guest-id", type: "rich_text" },
    Unused: { id: "unused-id", type: "rich_text" }
  };
  const mapping = {
    room: "Room",
    checkIn: "Check-in",
    checkOut: "Check-out",
    status: "Status",
    pendingAmount: "",
    bookingSource: "Status"
  };

  assert.deepEqual(
    getBookingQueryOptions(properties, mapping, "2026-12-10", "2026-12-11"),
    {
      page_size: 100,
      filterProperties: ["room-id", "check-in-id", "check-out-id", "status-id", "guest-id"],
      filter: {
        and: [
          { property: "Check-in", date: { on_or_before: "2026-12-11" } },
          { property: "Check-out", date: { after: "2026-12-10" } }
        ]
      }
    }
  );
});

test("does not apply an overlap filter without a distinct check-out date", () => {
  const properties = {
    Room: { id: "room-id", type: "rich_text" },
    "Check-in": { id: "check-in-id", type: "date" },
    "Guest name": { id: "guest-id", type: "rich_text" }
  };

  const query = getBookingQueryOptions(properties, {
    room: "Room",
    checkIn: "Check-in",
    checkOut: "",
    status: "",
    pendingAmount: "",
    bookingSource: "Source"
  }, "2026-12-10", "2026-12-11");

  assert.equal(query.filter, undefined);
  assert.deepEqual(query.filterProperties, ["room-id", "check-in-id", "guest-id"]);
});

test("auto-detects booking-source property names including booked-via fields", () => {
  assert.equal(getBookingSourceProperty(["Guest", "Booked Via", "Pending"]), "Booked Via");
});

test("prioritizes a referred source property over a generic booking-type field", () => {
  const properties = {
    "Booking type": { type: "select", select: { name: "Confirmed" } },
    refered: { type: "select", select: { name: "Airbnb" } }
  };

  assert.equal(getBookingSourceProperty(Object.keys(properties)), "refered");
  assert.equal(getBookingSource(properties, "refered"), "Airbnb");
  assert.equal(getBookingSource(properties, "Booking type"), "Airbnb");
});

test("finds Airbnb when the source property is mapped or clearly named", () => {
  const properties = {
    Channel: { type: "select", select: { name: "Airbnb" } },
    "Booking platform": { type: "rich_text", rich_text: [{ plain_text: "Direct" }] }
  };

  assert.equal(getBookingSource(properties, "Channel"), "Airbnb");
  assert.equal(getBookingSource(properties), "Airbnb");
});

test("recognizes an Airbnb source value when its field has an uncommon name", () => {
  const properties = {
    Guest: { type: "rich_text", rich_text: [{ plain_text: "Airbnb" }] },
    "Booked through": { type: "rich_text", rich_text: [{ plain_text: "Airbnb reservation" }] }
  };

  assert.equal(getBookingSource(properties), "Airbnb reservation");
  assert.equal(getBookingSource({ Guest: properties.Guest }), "");
});

test("reads Airbnb from a Notion status property", () => {
  const properties = {
    "Booking source": { type: "status", status: { name: "Airbnb" } }
  };

  assert.equal(getBookingSource(properties), "Airbnb");
});

test("recognizes the Air b&b option used by the Refered select", () => {
  const properties = {
    Refered: { type: "select", select: { name: "Air b&b" } }
  };
  const source = getBookingSource(properties, "refered");

  assert.equal(source, "Air b&b");
  assert.equal(isAirbnbSource(source), true);
  assert.equal(getPendingPaymentLabel("$125", source), "Airbnb");
});

test("reads Airbnb from URL and rollup source properties", () => {
  const properties = {
    "Source URL": { type: "url", url: "https://airbnb.com/rooms/123" },
    "Booking platform": {
      type: "rollup",
      rollup: {
        type: "array",
        array: [{ type: "select", select: { name: "Airbnb" } }]
      }
    }
  };

  assert.equal(getBookingSource(properties, "Source URL"), "https://airbnb.com/rooms/123");
  assert.equal(getBookingSource(properties, "Booking platform"), "Airbnb");
});

test("shows Airbnb as the pending payment label for Airbnb bookings", () => {
  assert.equal(getPendingPaymentLabel("$125", "Airbnb"), "Airbnb");
});

test("keeps the unpaid balance for bookings from other sources", () => {
  assert.equal(getPendingPaymentLabel("$125", "Direct"), "$125");
});

test("includes unbooked form options while excluding Room 4", () => {
  const options = Array.from({ length: 10 }, (_, index) => ({ name: `Room ${index + 1}` }));
  const schema = { type: "multi_select", multi_select: { options } };
  const pages = [{ properties: { Room: { type: "multi_select", multi_select: options.slice(0, 3) } } }];

  assert.deepEqual(getRoomNames(schema, pages, "Room"), [
    "Room 1", "Room 10", "Room 2", "Room 3", "Room 5", "Room 6", "Room 7", "Room 8", "Room 9"
  ]);
});

test("merges select options with existing bookings without excluding Room 40", () => {
  const schema = { type: "select", select: { options: [{ name: " Room 1 " }, { name: "Room 4 - Suite" }] } };
  const pages = [
    { properties: { Room: { type: "select", select: { name: "Room 1" } } } },
    { properties: { Room: { type: "select", select: { name: "Room 40" } } } }
  ];

  assert.deepEqual(getRoomNames(schema, pages, "Room"), ["Room 1", "Room 40"]);
});

test("continues discovering rooms from text properties without options", () => {
  const pages = [
    { properties: { Room: { type: "rich_text", rich_text: [{ plain_text: "Cabin" }] } } },
    { properties: { Room: { type: "title", title: [] } } },
    { properties: {} }
  ];

  assert.deepEqual(getRoomNames({ type: "rich_text" }, pages, "Room"), ["Cabin"]);
});

test("reflects options added to a refreshed schema without requiring bookings", () => {
  const schema = { type: "multi_select", multi_select: { options: [{ name: "Room 1" }] } };
  assert.deepEqual(getRoomNames(schema, [], "Room"), ["Room 1"]);

  schema.multi_select.options.push({ name: "Room 2" });
  assert.deepEqual(getRoomNames(schema, [], "Room"), ["Room 1", "Room 2"]);
});

test("groups rooms by property without changing the existing Room 4 exclusion", () => {
  const schema = {
    type: "select",
    select: { options: ["Room 1", "room 2 - Suite", "Room 3", "Room 4", "Room 4 - Suite", "Room 5", "Room 10", "Room 40", "Cabin"].map(name => ({ name })) }
  };
  const rooms = getRoomNames(schema, [], "Room");

  assert.deepEqual(getPropertyRooms(rooms, "lachit-nagar"), ["Room 1", "Room 3", "room 2 - Suite"]);
  assert.deepEqual(getPropertyRooms(rooms, "chandmari"), ["Cabin", "Room 10", "Room 40", "Room 5"]);
});

test("builds a booking page with form values and the requested defaults only", () => {
  const schema = {
    "Room ": { type: "select" },
    "Check-in": { type: "date" },
    "Check-out": { type: "date" },
    "Guest Name": { type: "title" },
    "Room Price": { type: "number" },
    "Amount Paid": { type: "number" },
    "Pending Amount": { type: "number" },
    Date: { type: "date" },
    "Confirmation #": { type: "rich_text" },
    "Payment Status": { type: "select" },
    Refered: { type: "select", select: { options: [{ name: "Rick" }, { name: "Shantanu" }] } },
    Audit: { type: "select" },
    Notes: { type: "rich_text" },
    Expenses: { type: "number" },
    "Expense TAG": { type: "multi_select" }
  };

  assert.deepEqual(
    buildBookingPageProperties(schema, {}, {
      room: "Room 2",
      checkIn: "2026-12-30",
      checkOut: "2027-01-02",
      guestName: "Guest",
      referedBy: "Rick",
      totalAmount: "1200",
      amountPaid: "200",
      pendingAmount: "1000"
    }, "2026-12-29"),
    {
      "Room ": { select: { name: "Room 2" } },
      "Check-in": { date: { start: "2026-12-30" } },
      "Check-out": { date: { start: "2027-01-02" } },
      "Guest Name": { title: [{ text: { content: "Guest" } }] },
      "Room Price": { number: 1200 },
      "Amount Paid": { number: 200 },
      "Pending Amount": { number: 1000 },
      Date: { date: { start: "2026-12-29" } },
      "Confirmation #": { rich_text: [{ text: { content: "Confirmed" } }] },
      "Payment Status": { select: { name: "Inquiry" } },
      Refered: { select: { name: "Rick" } },
      Audit: { select: { name: "Un-Audited" } }
    }
  );

  assert.throws(
    () => buildBookingPageProperties(schema, {}, {
      room: "Room 2",
      checkIn: "2026-12-30",
      checkOut: "2027-01-02",
      guestName: "Guest",
      referedBy: "Someone else",
      totalAmount: "1200",
      amountPaid: "200",
      pendingAmount: "1000"
    }, "2026-12-29"),
    /Choose an available option for "Refered"/
  );
});

test("does not write blank expense fields and rejects invalid amount values", () => {
  const schema = {
    Room: { type: "select" },
    "Check-in": { type: "date" },
    "Check-out": { type: "date" },
    "Guest Name": { type: "title" },
    "Room Price": { type: "number" },
    "Date": { type: "date" },
    "Confirmation #": { type: "rich_text" },
    "Payment Status": { type: "select" },
    Refered: { type: "select" },
    Audit: { type: "select" },
    Notes: { type: "rich_text" },
    Expenses: { type: "number" },
    "Expense TAG": { type: "multi_select" }
  };
  const booking = {
    room: "Room 1",
    checkIn: "2026-12-30",
    checkOut: "2026-12-31",
    guestName: "Guest",
    referedBy: "Shantanu",
    totalAmount: "500",
    amountPaid: "",
    pendingAmount: ""
  };

  const properties = buildBookingPageProperties(schema, {}, booking, "2026-12-29");
  assert.equal("Notes" in properties, false);
  assert.equal("Expenses" in properties, false);
  assert.equal("Expense TAG" in properties, false);

  assert.throws(
    () => buildBookingPageProperties(schema, {}, { ...booking, totalAmount: "not-an-amount" }, "2026-12-29"),
    /Amounts must be valid numbers/
  );
});
