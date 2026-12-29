"use client";

import { useState, useEffect, useRef } from "react";
import axios from "axios";
import { format, addDays } from "date-fns";
import { LogOut, Home, RefreshCw, Settings, AlertCircle, Calendar as CalendarIcon, CheckCircle2, XCircle, User, ArrowRight, Plus, X } from "lucide-react";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getBookingCreateFields, getBookingQueryOptions, getBookingSource, getBookingSourceProperty, getPendingPaymentLabel, getPropertyRooms, getRoomNames, textOf } from "@/lib/notion.mjs";

const mappingSchema = z.object({
  room: z.string().min(1, "Room name is required"),
  checkIn: z.string().min(1, "Check-in date is required"),
  checkOut: z.string().optional(),
  status: z.string().optional(),
  bookedValues: z.array(z.string()).optional(),
  pendingAmount: z.string().optional(),
  bookingSource: z.string().optional()
});

const tokenSchema = z.object({
  token: z.string()
    .min(1, "Notion integration token is required.")
    .regex(/^secret_[a-zA-Z0-9]+$/, "Token must be a valid Notion integration secret (starts with 'secret_').")
});

export default function Dashboard() {
  const [phase, setPhase] = useState("loading"); // loading, token, setup, dashboard
  const [config, setConfig] = useState({ dbId: "", hasEnvToken: false });
  const [tokenDraft, setTokenDraft] = useState("");
  const [token, setToken] = useState("");
  const [schema, setSchema] = useState(null);
  const [dbTitle, setDbTitle] = useState("SAFE HAVEN HOMESTAY");
  
  const [mapping, setMapping] = useState({ room: "", checkIn: "", checkOut: "", status: "", bookedValues: [], pendingAmount: "", bookingSource: "" });
  // Get today's date safely in the local timezone formatted as YYYY-MM-DD
  const getTodayLocalStr = () => format(new Date(), "yyyy-MM-dd");
  
  const [selectedDate, setSelectedDate] = useState(() => getTodayLocalStr());
  const [selectedProperty, setSelectedProperty] = useState("lachit-nagar");
  
  const [bookings, setBookings] = useState([]);
  const [rooms, setRooms] = useState([]);
  const [loading, setLoading] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [error, setError] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);
  const [countdown, setCountdown] = useState(30);
  const [isBookingFormOpen, setIsBookingFormOpen] = useState(false);
  const [isCreatingBooking, setIsCreatingBooking] = useState(false);
  const [bookingDraft, setBookingDraft] = useState({
    room: "",
    checkIn: "",
    checkOut: "",
    guestName: "",
    referedBy: "",
    totalAmount: "",
    amountPaid: "",
    pendingAmount: ""
  });
  const requestId = useRef(0);
  const activeRequest = useRef(null);
  const roomNamesCache = useRef(new Map());

  const nReq = async (path, body = null, signal, requestToken = token) => {
    const url = "/api" + path;
    const headers = {
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json"
    };
    if (requestToken && requestToken !== "env") {
      headers["Authorization"] = "Bearer " + requestToken;
    }
    const res = await axios({
      method: body ? "POST" : "GET",
      url,
      headers,
      data: body,
      signal,
      validateStatus: () => true
    });
    if (res.status >= 400) {
      throw new Error(res.data?.message || `HTTP ${res.status}`);
    }
    return res.data;
  };

  useEffect(() => {
    const init = async () => {
      try {
        const res = await axios.get("/api/config");
        const conf = res.data;
        setConfig(conf);
        
        if (conf.hasEnvToken) {
          setToken("env");
          connect(true, conf.dbId, "env");
        } else {
          setPhase("token");
        }
      } catch (e) {
        console.error("Config fetch failed:", e);
        setPhase("token");
      }
    };
    init();
  }, []);

  const connect = async (auto = false, useDbId = config.dbId, useToken = token) => {
    if (!auto) {
      try {
        tokenSchema.parse({ token: tokenDraft });
      } catch (err) {
        if (err instanceof z.ZodError) {
          setError(err.errors[0].message);
        } else {
          setError("Invalid token format.");
        }
        return;
      }
      setToken(tokenDraft);
      useToken = tokenDraft;
    }
    
    setError("");
    setLoading(true);
    try {
      const db = await nReq("/databases/" + useDbId, null, undefined, useToken);
      setSchema(db);
      setDbTitle(db.title?.[0]?.plain_text || "SAFE HAVEN HOMESTAY");
      
      const props = db.properties;
      const propKeys = Object.keys(props);
      
      const room = propKeys.find(k => k.toLowerCase() === "room" || k.toLowerCase() === "rooms") || 
                   propKeys.find(k => k.toLowerCase().includes("room")) ||
                   propKeys.find(k => props[k].type === "select" && k.toLowerCase().includes("room")) || 
                   propKeys.find(k => props[k].type === "title") || 
                   "";
                   
      const checkIn = propKeys.find(k => k.toLowerCase() === "check-in") || 
                      propKeys.find(k => props[k].type === "date" && k.toLowerCase().includes("in")) || 
                      propKeys.find(k => props[k].type === "date") || 
                      "";
                      
      const checkOut = propKeys.find(k => k.toLowerCase() === "check-out") || 
                       propKeys.find(k => props[k].type === "date" && k.toLowerCase().includes("out")) || 
                       "";
                       
      const status = propKeys.find(k => k.toLowerCase() === "confirmation #") || 
                     propKeys.find(k => k.toLowerCase() === "status" || k.toLowerCase().includes("booking")) || 
                     "";
      const pendingAmount = propKeys.find(k => {
        const name = k.toLowerCase();
        return name.includes("pending") || name.includes("balance") || name.includes("outstanding") ||
          name.includes("amount due") || name.includes("amount left") || name.includes("remaining");
      }) || propKeys.find(k => k.toLowerCase().includes("amount")) || "";
      const bookingSource = getBookingSourceProperty(propKeys);
      
      setMapping(m => ({ ...m, room, checkIn, checkOut, status, bookedValues: ["Confirmed"], pendingAmount, bookingSource }));
      setHasLoaded(false);
      setCountdown(30);
      setPhase("dashboard");
    } catch (e) {
      setError(e.message);
      if (auto) setPhase("token");
    }
    setLoading(false);
  };

  const fetchData = async (refreshRoomNames = false) => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const currentRequest = ++requestId.current;
    setLoading(true);
    try {
      let activeSchema = schema;
      if (refreshRoomNames) {
        activeSchema = await nReq("/databases/" + config.dbId, null, controller.signal);
        if (currentRequest !== requestId.current) return;
        setSchema(activeSchema);
        setDbTitle(activeSchema.title?.[0]?.plain_text || "SAFE HAVEN HOMESTAY");
      }

      const roomSchema = activeSchema?.properties?.[mapping.room];
      if (!roomSchema) {
        throw new Error("The mapped room property was not found in the Notion database. Check your property mapping.");
      }

      const nextDate = format(addDays(new Date(`${selectedDate}T00:00:00`), 1), "yyyy-MM-dd");
      const queryOptions = getBookingQueryOptions(activeSchema.properties, mapping, selectedDate, nextDate);
      const queryPages = async (filter, propertyIds) => {
        const searchParams = new URLSearchParams();
        propertyIds.forEach(id => searchParams.append("filter_properties", id));
        const queryString = searchParams.toString();
        const queryPath = `/databases/${config.dbId}/query${queryString ? `?${queryString}` : ""}`;
        const results = [];
        let body = { page_size: 100 };
        if (filter) body.filter = filter;

        while (true) {
          const response = await nReq(queryPath, body, controller.signal);
          results.push(...response.results);
          if (!response.has_more) break;
          if (!response.next_cursor) {
            throw new Error("Notion indicated more results but did not return a pagination cursor.");
          }
          body = { ...body, start_cursor: response.next_cursor };
        }
        return results;
      };

      const roomCacheKey = `${config.dbId}:${mapping.room}`;
      const roomSchemaHasOptions = roomSchema.type === "select" || roomSchema.type === "multi_select";
      const cachedRoomNames = roomNamesCache.current.get(roomCacheKey);
      const needsRoomScan = !roomSchemaHasOptions && (!cachedRoomNames || refreshRoomNames);
      const [all, scannedRoomPages] = await Promise.all([
        queryPages(queryOptions.filter, queryOptions.filterProperties),
        needsRoomScan
          ? queryPages(null, roomSchema.id ? [roomSchema.id] : [])
          : Promise.resolve(null)
      ]);
      
      if (currentRequest !== requestId.current) return;
      setBookings(all);
      const discoveredRooms = scannedRoomPages
        ? getRoomNames(roomSchema, scannedRoomPages, mapping.room)
        : cachedRoomNames || [];
      const nextRooms = getRoomNames(roomSchema, [...discoveredRooms, ...all], mapping.room);
      setRooms(nextRooms);
      if (!roomSchemaHasOptions) roomNamesCache.current.set(roomCacheKey, nextRooms);
      setHasLoaded(true);
      setLastUpdated(new Date());
      setError("");
      setCountdown(30);
    } catch (e) {
      if (currentRequest === requestId.current && !controller.signal.aborted) setError(e.message);
    } finally {
      if (currentRequest === requestId.current) {
        activeRequest.current = null;
        setLoading(false);
      }
    }
  };

  const createBooking = async (event) => {
    event.preventDefault();
    setIsCreatingBooking(true);
    setError("");

    try {
      if (!bookingDraft.checkIn || !bookingDraft.checkOut) {
        throw new Error("Check-in and check-out dates are required.");
      }
      if (bookingDraft.checkOut <= bookingDraft.checkIn) {
        throw new Error("Check-out must be later than check-in.");
      }

      const headers = {};
      if (token && token !== "env") headers.Authorization = `Bearer ${token}`;

      const response = await axios.post("/api/bookings", {
        dbId: config.dbId,
        today: format(new Date(), "yyyy-MM-dd"),
        booking: bookingDraft
      }, { headers, validateStatus: () => true });

      if (response.status >= 400) {
        const detail = response.data?.message || `HTTP ${response.status}`;
        if (response.status === 403 && response.data?.code) {
          throw new Error(`Notion denied row creation. Confirm the integration has Insert content capability and is connected to this database. ${detail}`);
        }
        throw new Error(detail);
      }

      const createdCheckIn = bookingDraft.checkIn;
      setIsBookingFormOpen(false);
      setBookingDraft({
        room: "",
        checkIn: "",
        checkOut: "",
        guestName: "",
        referedBy: "",
        totalAmount: "",
        amountPaid: "",
        pendingAmount: ""
      });
      setSelectedDate(createdCheckIn);
      if (createdCheckIn === selectedDate) await fetchData(true);
    } catch (createError) {
      setError(createError.message || "Could not create the booking.");
    } finally {
      setIsCreatingBooking(false);
    }
  };

  useEffect(() => {
    let refreshTimer, cdTimer;
    let active = true;
    if (phase === "dashboard") {
      const refresh = async () => {
        await fetchData();
        if (active) refreshTimer = setTimeout(refresh, 30000);
      };
      refresh();
      cdTimer = setInterval(() => {
        setCountdown(c => (c <= 1 ? 30 : c - 1));
      }, 1000);
    }
    return () => {
      active = false;
      clearTimeout(refreshTimer);
      clearInterval(cdTimer);
      activeRequest.current?.abort();
      requestId.current++;
    };
  }, [phase, selectedDate]);

  const launchDashboard = () => {
    try {
      mappingSchema.parse(mapping);
      setError("");
      setHasLoaded(false);
      setPhase("dashboard");
      setCountdown(30);
    } catch (err) {
      if (err instanceof z.ZodError) {
        setError(err.errors[0].message);
      } else {
        setError("Invalid mapping configuration.");
      }
    }
  };

  const dateOf = (prop) => {
    if (!prop) return null;
    let d = null;
    if (prop.type === "date") d = prop.date;
    if (prop.type === "formula" && prop.formula?.type === "date") d = prop.formula.date;
    if (!d) return null;
    return { start: d.start, end: d.end || d.start };
  };

  const isBooked = (page, dateStr) => {
    const m = mapping;
    
    // Status checking (case-insensitive and trimmed to avoid spaces breaking it)
    // Note: m.status must EXACTLY match the property name, including case and spaces.
    // If the user selected 'Confirmation #' but Notion returns 'confirmation #', it could fail.
    // So we safely check if the property exists first.
    if (m.status && m.bookedValues.length > 0) {
      // Safely find the actual property key in case of case-mismatch from mapping
      const actualStatusPropKey = Object.keys(page.properties).find(k => k.toLowerCase() === m.status.toLowerCase());
      
      if (actualStatusPropKey) {
        const statusText = textOf(page.properties[actualStatusPropKey]).trim().toLowerCase();
        const allowed = m.bookedValues.map(v => v.trim().toLowerCase());
        
        // If the status isn't one of the allowed values (e.g. "Confirmed"), it's not booked!
        if (!allowed.includes(statusText)) {
          return false;
        }
      }
    }
    
    const ci = dateOf(page.properties[m.checkIn]);
    if (!ci) return false; // Without a check-in date, we can't determine booking
    
    // Fallback: If there is no separate checkOut field mapped, see if the checkIn field contains a range 
    // Notion API returns ranges inside the same property like: { start: '2026-05-01', end: '2026-05-03' }
    let end = ci.end; 
    
    // If a separate checkOut column is mapped, override it
    if (m.checkOut) {
      const co = dateOf(page.properties[m.checkOut]);
      if (co) end = co.start || co.end;
    }
    
    if (!end) end = ci.start;

    // Use string comparisons (YYYY-MM-DD) instead of Date objects to completely avoid timezone shifting
    const startDateStr = ci.start.split('T')[0];
    const endDateStr = end.split('T')[0];
    const checkDateStr = dateStr.split('T')[0];

    if (startDateStr === endDateStr) {
      // Single day booking
      return checkDateStr === startDateStr;
    } else {
      // Range booking: lexical string comparison works perfectly for YYYY-MM-DD
      // Check date must be >= start date AND < end date
      return checkDateStr >= startDateStr && checkDateStr < endDateStr;
    }
  };

  const bookingFor = (room, dateStr) => {
    return bookings.find(b => {
      const prop = b.properties[mapping.room];
      let roomMatches = false;
      
      // Handle multi_select rooms - check if the requested room is in the array
      if (prop && prop.type === "multi_select" && prop.multi_select) {
        roomMatches = prop.multi_select.some(s => s.name && s.name.trim() === room);
      } else {
        // Handle single select or text field
        roomMatches = textOf(prop).trim() === room;
      }
      
      return roomMatches && isBooked(b, dateStr);
    });
  };

  if (phase === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="flex items-center gap-3 text-muted-foreground">
          <RefreshCw className="h-5 w-5 animate-spin" />
          <strong className="text-lg font-medium text-foreground">Connecting to environment...</strong>
        </div>
      </div>
    );
  }

  if (phase === "token") {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mb-4">
              <Home className="h-6 w-6 text-primary" />
            </div>
            <CardTitle className="text-2xl">Room availability</CardTitle>
            <CardDescription>Connect your Notion booking database to see which rooms are free — updating every 30 seconds.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="token" className="text-sm font-medium">Notion integration token</Label>
              <Input
                id="token"
                type="password"
                placeholder="secret_xxxxxxxxxxxxxxxxxxxx"
                className={`h-11 w-full ${error.includes("token") || error.includes("secret") ? "border-destructive ring-destructive/20" : ""}`}
                value={tokenDraft}
                onChange={e => { setTokenDraft(e.target.value); setError(""); }}
                onKeyDown={e => e.key === "Enter" && connect()}
              />
              <p className="text-xs text-muted-foreground mt-2">
                Create an integration at <a href="https://www.notion.so/my-integrations" target="_blank" rel="noreferrer" className="text-primary hover:underline font-medium">notion.so/my-integrations</a>
              </p>
            </div>
            
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Error</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </CardContent>
          <CardFooter className="pt-6 border-t mt-4">
            <Button className="w-full h-11 text-base font-semibold" onClick={() => connect()} disabled={loading}>
              {loading ? <><RefreshCw className="h-5 w-5 mr-2 animate-spin" /> Connecting...</> : "Connect"}
            </Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  if (phase === "setup") {
    const propEntries = schema ? Object.entries(schema.properties) : [];
    
    const getStatusVals = () => {
      if (!mapping.status || !schema) return [];
      const sp = schema.properties[mapping.status];
      return sp?.select?.options?.map(o => o.name) || sp?.multi_select?.options?.map(o => o.name) || ["Confirmed"];
    };
    
    const statusVals = getStatusVals();

    const toggleBookedValue = (val) => {
      setMapping(m => {
        const idx = m.bookedValues.indexOf(val);
        const newVals = [...m.bookedValues];
        if (idx >= 0) newVals.splice(idx, 1);
        else newVals.push(val);
        return { ...m, bookedValues: newVals };
      });
    };

    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <Card className="w-full max-w-lg">
          <CardHeader>
            <CardTitle className="text-xl">Map your properties</CardTitle>
            <CardDescription>We've auto-detected your database structure. Confirm or adjust below.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label className="text-sm font-medium">Room / unit name <span className="text-destructive">*</span></Label>
              <Select value={mapping.room} onValueChange={v => { setMapping(m => ({ ...m, room: v })); setError(""); }}>
                <SelectTrigger className={`w-full h-11 ${error.includes("Room") ? "border-destructive ring-destructive/20" : ""}`}>
                  <SelectValue placeholder="— select —">
                    {mapping.room || "— select —"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {propEntries.map(([k]) => <SelectItem key={k} value={k}>{k}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            
            <div className="space-y-2">
              <Label className="text-sm font-medium">Check-in date <span className="text-destructive">*</span></Label>
              <Select value={mapping.checkIn} onValueChange={v => { setMapping(m => ({ ...m, checkIn: v })); setError(""); }}>
                <SelectTrigger className={`w-full h-11 ${error.includes("Check-in") ? "border-destructive ring-destructive/20" : ""}`}>
                  <SelectValue placeholder="— select —">
                    {mapping.checkIn || "— select —"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {propEntries.filter(([,p]) => p.type === "date").map(([k]) => <SelectItem key={k} value={k}>{k}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            
            <div className="space-y-2">
              <Label className="text-sm font-medium flex items-center justify-between">
                <span>Check-out date</span>
                <span className="text-xs text-muted-foreground font-normal">(optional)</span>
              </Label>
              <Select value={mapping.checkOut} onValueChange={v => setMapping(m => ({ ...m, checkOut: v }))}>
                <SelectTrigger className="w-full h-11">
                  <SelectValue placeholder="— not set —">
                    {mapping.checkOut || "— not set —"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {propEntries.filter(([,p]) => p.type === "date").map(([k]) => <SelectItem key={k} value={k}>{k}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            
            <div className="space-y-2">
              <Label className="text-sm font-medium flex items-center justify-between">
                <span>Booking status</span>
                <span className="text-xs text-muted-foreground font-normal">(optional)</span>
              </Label>
              <Select value={mapping.status} onValueChange={v => setMapping(m => ({ ...m, status: v, bookedValues: ["Confirmed"] }))}>
                <SelectTrigger className="w-full h-11">
                  <SelectValue placeholder="— select —">
                    {mapping.status || "— select —"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {propEntries.filter(([,p]) => ["select", "multi_select", "rich_text"].includes(p.type)).map(([k]) => <SelectItem key={k} value={k}>{k}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-medium flex items-center justify-between">
                <span>Unpaid balance</span>
                <span className="text-xs text-muted-foreground font-normal">(optional)</span>
              </Label>
              <Select value={mapping.pendingAmount} onValueChange={v => setMapping(m => ({ ...m, pendingAmount: v }))}>
                <SelectTrigger className="w-full h-11">
                  <SelectValue placeholder="— not set —">
                    {mapping.pendingAmount || "— not set —"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {propEntries.map(([k]) => <SelectItem key={k} value={k}>{k}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-medium flex items-center justify-between">
                <span>Booking source</span>
                <span className="text-xs text-muted-foreground font-normal">(optional)</span>
              </Label>
              <Select value={mapping.bookingSource} onValueChange={v => setMapping(m => ({ ...m, bookingSource: v }))}>
                <SelectTrigger className="w-full h-11">
                  <SelectValue placeholder="— not set —">
                    {mapping.bookingSource || "— not set —"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {propEntries.map(([k]) => <SelectItem key={k} value={k}>{k}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {statusVals.length > 0 && (
              <div className="space-y-2 pt-2">
                <Label>Which values mean "booked"? <span className="text-muted-foreground font-normal">(tap to select)</span></Label>
                <div className="flex flex-wrap gap-2">
                  {statusVals.map(v => (
                    <Badge 
                      key={v}
                      variant={mapping.bookedValues.includes(v) ? "default" : "outline"}
                      className="cursor-pointer"
                      onClick={() => toggleBookedValue(v)}
                    >
                      {v}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
            
            {error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertTitle>Error</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </CardContent>
          <CardFooter className="flex flex-col-reverse sm:flex-row justify-between gap-3 pt-6 border-t mt-4">
            <Button variant="outline" className="w-full sm:w-auto h-11" onClick={() => setPhase("dashboard")}>Back</Button>
            <Button className="w-full sm:w-auto h-11" onClick={launchDashboard}>Launch dashboard</Button>
          </CardFooter>
        </Card>
      </div>
    );
  }

  // Dashboard Phase
  // Safely parse the selected date string (YYYY-MM-DD) into a local Date object to avoid UTC shifting
  const [sYear, sMonth, sDay] = selectedDate.split("-").map(Number);
  const localSelectedDate = new Date(sYear, sMonth - 1, sDay);
  const nextD = format(addDays(localSelectedDate, 1), "yyyy-MM-dd");

  const avail = [];
  const booked = [];
  const propertyRooms = hasLoaded ? getPropertyRooms(rooms, selectedProperty) : [];
  const createFields = getBookingCreateFields(schema?.properties, mapping);
  const referedSchema = schema?.properties?.[createFields.bookingSource];
  const referedOptions = referedSchema?.[referedSchema.type]?.options?.map(option => option.name) || [];
  
  for (const room of propertyRooms) {
    const bk = bookingFor(room, selectedDate);
    const nextBk = bookingFor(room, nextD);
    if (bk) booked.push({ room, bk, nextBk });
    else avail.push({ room, bk, nextBk });
  }

  const renderRoomCard = ({ room, bk, nextBk }, isAvailable) => {
    let guest = "", dates = "", pendingAmount = "", bookingSource = "";
    if (bk) {
      const ge = Object.entries(bk.properties).find(([k]) => {
        const l = k.toLowerCase();
        return k !== mapping.room && (l.includes("guest") || l.includes("name") || l.includes("customer") || l.includes("client") || l.includes("title"));
      });
      if (ge) guest = textOf(ge[1]);
      const amount = mapping.pendingAmount ? textOf(bk.properties[mapping.pendingAmount]) : "";
      bookingSource = getBookingSource(bk.properties, mapping.bookingSource);
      pendingAmount = getPendingPaymentLabel(amount, bookingSource);
      const ci = dateOf(bk.properties[mapping.checkIn]);
      const co = mapping.checkOut ? dateOf(bk.properties[mapping.checkOut]) : null;
      
      if (ci) { 
        let end = ci.end;
        if (co) end = co.start || co.end;
        
        // Strip out times/timezones from the visual display to avoid confusion
        const startStr = ci.start.split('T')[0];
        const endStr = end ? end.split('T')[0] : "";
        
        // Only show range if end exists and is different from start
        if (endStr && endStr !== startStr) {
            dates = `${startStr} to ${endStr}`;
        } else {
            dates = startStr || ""; 
        }
      }
    }

    return (
      <Card key={room} className="flex flex-col h-full hover:shadow-md transition-shadow duration-200 overflow-hidden">
        <CardHeader className={`flex flex-row items-center justify-between gap-2 space-y-0 p-4 border-b ${isAvailable ? 'bg-green-50/50 dark:bg-green-950/20' : 'bg-red-50/50 dark:bg-red-950/20'}`}>
          <CardTitle className="min-w-0 truncate text-base font-semibold">{room}</CardTitle>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {isAvailable ?
              <Badge variant="outline" className="bg-green-100 text-green-700 border-green-200 dark:bg-green-900/50 dark:text-green-400 dark:border-green-800"><CheckCircle2 className="w-3 h-3 mr-1"/> Available</Badge> :
              <Badge variant="outline" className="bg-red-100 text-red-700 border-red-200 dark:bg-red-900/50 dark:text-red-400 dark:border-red-800"><XCircle className="w-3 h-3 mr-1"/> Booked</Badge>
            }
          </div>
        </CardHeader>
        <CardContent className="flex-1 p-4 pt-4 flex flex-col">
          {(guest || dates || pendingAmount) ? (
            <div className="space-y-2 text-sm text-muted-foreground mb-4">
              {guest && (
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 shrink-0 opacity-70" /> 
                  <span className="font-medium text-foreground">{guest}</span>
                </div>
              )}
              {dates && (
                <div className="flex items-center gap-2">
                  <CalendarIcon className="h-4 w-4 shrink-0 opacity-70" /> 
                  <span>{dates}</span>
                </div>
              )}
              {pendingAmount !== "" && (
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
                  <span className="font-medium">Pending to pay</span>
                  {pendingAmount === "Airbnb" ? (
                    <Badge variant="outline" className="border-rose-300 bg-rose-100 text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
                      Airbnb
                    </Badge>
                  ) : (
                    <span className="break-all text-right font-semibold">{pendingAmount}</span>
                  )}
                </div>
              )}
            </div>
          ) : !hasLoaded ? (
            <span>{error ? "Update failed" : "Waiting for first update"}</span>
          ) : (
            <div className="text-sm text-muted-foreground/60 italic mb-4">No guest info</div>
          )}
          
          <div className={`mt-auto pt-3 border-t text-xs font-medium flex items-center gap-1.5 ${
            nextBk && bk && nextBk.id === bk.id ? "text-blue-600 dark:text-blue-400" :
            nextBk ? "text-red-600 dark:text-red-400" : "text-green-600 dark:text-green-400"
          }`}>
            <ArrowRight className="w-3.5 h-3.5" />
            {nextBk && bk && nextBk.id === bk.id ? "Continues tomorrow" :
             nextBk ? "Booked tomorrow" : "Available tomorrow"}
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-muted/20">
      <header className="sticky top-0 z-10 flex flex-col gap-3 border-b bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-4">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 truncate text-lg font-bold tracking-tight sm:text-xl">
            <Home className="h-5 w-5 shrink-0" />
            {dbTitle}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">Booking availability dashboard</p>
        </div>
        
        <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-end sm:gap-4">
          <div className="flex items-center text-xs text-muted-foreground">
            {loading ? (
              <span className="flex items-center"><RefreshCw className="h-3 w-3 mr-2 animate-spin" /> Refreshing...</span>
            ) : (
              <span className="flex items-center gap-1.5 whitespace-nowrap">
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
                </span>
                <span className="sm:hidden">Updated {lastUpdated ? format(lastUpdated, "HH:mm") : "—"}</span>
                <span className="hidden sm:inline">Updated {lastUpdated ? format(lastUpdated, "HH:mm") : "—"} · next in {countdown}s</span>
              </span>
            )}
          </div>
          
          <Button variant="outline" size="icon" onClick={() => fetchData(true)} className="sm:hidden" aria-label="Refresh bookings" title="Refresh bookings">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" onClick={() => fetchData(true)} className="hidden sm:flex">
            <RefreshCw className="mr-2 h-4 w-4" />
            Refresh
          </Button>

          <Button size="sm" disabled={!hasLoaded} onClick={() => { setError(""); setIsBookingFormOpen(true); }}>
            <Plus className="mr-2 h-4 w-4" />
            Add booking
          </Button>
          
          <Button variant="outline" size="icon" onClick={() => { setPhase("setup"); }} title="Settings">
            <Settings className="h-4 w-4" />
          </Button>
          
          <form method="POST" action="/api/auth/signout">
            <Button variant="ghost" size="sm" type="submit" className="text-muted-foreground hover:text-foreground">
              <LogOut className="h-4 w-4 sm:mr-2" />
              <span className="hidden sm:inline">Log out</span>
            </Button>
          </form>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
        {error && (
          <Alert variant="destructive" className="mb-6">
            <AlertCircle className="h-4 w-4" />
            <AlertTitle>Error</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <fieldset className="mb-6">
          <legend className="mb-3 text-sm font-semibold">Choose a property</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { value: "lachit-nagar", name: "3BHK", location: "Lachit Nagar", description: "Rooms 1, 2 and 3" },
              { value: "chandmari", name: "6BHK", location: "Chandmari", description: "All other rooms" }
            ].map(property => (
              <label key={property.value} className={`flex cursor-pointer items-center gap-3 rounded-lg border p-4 transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 ${selectedProperty === property.value ? "border-primary bg-primary/5 shadow-sm" : "bg-card hover:bg-muted/50"}`}>
                <input
                  type="radio"
                  name="property"
                  value={property.value}
                  checked={selectedProperty === property.value}
                  onChange={() => setSelectedProperty(property.value)}
                  className="h-4 w-4 shrink-0 accent-primary"
                />
                <span className="min-w-0">
                  <span className="block font-semibold">{property.name} <span className="font-normal text-muted-foreground">({property.location})</span></span>
                  <span className="mt-1 block text-xs text-muted-foreground">{property.description}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="mb-6 flex flex-col gap-4 rounded-lg border bg-card p-4 shadow-sm md:mb-8 md:flex-row md:items-center md:justify-between md:gap-6 md:p-6">
          <div className="flex w-full items-center gap-3 md:w-auto">
            <Label htmlFor="availability-date" className="shrink-0 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Date</Label>
            <Input 
              id="availability-date"
              type="date" 
              value={selectedDate} 
              onChange={e => setSelectedDate(e.target.value)}
              className="h-10 min-w-0 flex-1 sm:w-[180px] sm:flex-none"
            />
            <Button variant="secondary" className="h-10 shrink-0 px-3 sm:px-4" onClick={() => setSelectedDate(getTodayLocalStr())}>
              Today
            </Button>
          </div>
          
          <div className="flex w-full items-center justify-around self-center border-t pt-3 md:w-auto md:justify-center md:gap-10 md:border-0 md:pt-0">
            <div className="min-w-0 text-center">
              <div className="text-2xl font-bold text-green-600 dark:text-green-500">{hasLoaded ? avail.length : "—"}</div>
              <div className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground sm:text-xs">Available</div>
            </div>
            <div className="h-10 w-px bg-border"></div>
            <div className="min-w-0 text-center">
              <div className="text-2xl font-bold text-red-600 dark:text-red-500">{hasLoaded ? booked.length : "—"}</div>
              <div className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground sm:text-xs">Booked</div>
            </div>
            <div className="h-10 w-px bg-border"></div>
            <div className="min-w-0 text-center">
              <div className="text-2xl font-bold text-primary">{hasLoaded ? propertyRooms.length : "—"}</div>
              <div className="mt-1 text-[10px] uppercase tracking-wider text-muted-foreground sm:text-xs">Total</div>
            </div>
          </div>
        </div>

        {!hasLoaded && loading && (
          <div role="status" className="flex items-center justify-center gap-2 py-20 text-muted-foreground">
            <RefreshCw className="h-5 w-5 animate-spin" />
            Loading room availability...
          </div>
        )}

        {hasLoaded && propertyRooms.length === 0 && (
          <div className="text-center py-20 text-muted-foreground">
            <CalendarIcon className="h-12 w-12 mx-auto mb-4 opacity-20" />
            <h3 className="text-lg font-medium text-foreground mb-1">No rooms found for this property</h3>
            <p>Check the room options or entries in your Notion database and the room property mapping.</p>
          </div>
        )}

        {avail.length > 0 && (
          <div className="mb-10">
            <h2 className="text-lg font-semibold flex items-center gap-2 mb-4">
              <span className="w-3 h-3 rounded-full bg-green-500"></span>
              Available ({avail.length})
              <div className="h-px bg-border flex-1 ml-2"></div>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {avail.map(x => renderRoomCard(x, true))}
            </div>
          </div>
        )}

        {booked.length > 0 && (
          <div>
            <h2 className="text-lg font-semibold flex items-center gap-2 mb-4">
              <span className="w-3 h-3 rounded-full bg-red-500"></span>
              Booked ({booked.length})
              <div className="h-px bg-border flex-1 ml-2"></div>
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {booked.map(x => renderRoomCard(x, false))}
            </div>
          </div>
        )}
      </main>

      {isBookingFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card role="dialog" aria-modal="true" aria-labelledby="add-booking-title" className="max-h-[90vh] w-full max-w-xl overflow-y-auto shadow-xl">
            <CardHeader className="flex flex-row items-start justify-between gap-4">
              <div>
                <CardTitle id="add-booking-title">Add booking</CardTitle>
                <CardDescription>
                  Create a row in the connected database. Signed-in app users can add rows even if their own Notion access is view-only.
                </CardDescription>
              </div>
              <Button type="button" variant="ghost" size="icon" aria-label="Close add booking" onClick={() => setIsBookingFormOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={createBooking}>
                <div className="space-y-2">
                  <Label htmlFor="booking-room">Room <span className="text-destructive">*</span></Label>
                  <select
                    id="booking-room"
                    required
                    value={bookingDraft.room}
                    onChange={event => setBookingDraft(draft => ({ ...draft, room: event.target.value }))}
                    className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  >
                    <option value="">Choose a room</option>
                    {propertyRooms.map(room => <option key={room} value={room}>{room}</option>)}
                  </select>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="booking-check-in">Check-in <span className="text-destructive">*</span></Label>
                    <Input
                      id="booking-check-in"
                      type="date"
                      required
                      value={bookingDraft.checkIn}
                      onChange={event => setBookingDraft(draft => ({ ...draft, checkIn: event.target.value }))}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="booking-check-out">Check-out <span className="text-destructive">*</span></Label>
                    <Input
                      id="booking-check-out"
                      type="date"
                      required
                      value={bookingDraft.checkOut}
                      onChange={event => setBookingDraft(draft => ({ ...draft, checkOut: event.target.value }))}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="booking-guest">{createFields.guestName || "Guest name"} <span className="text-destructive">*</span></Label>
                  <Input
                    id="booking-guest"
                    required
                    value={bookingDraft.guestName}
                    onChange={event => setBookingDraft(draft => ({ ...draft, guestName: event.target.value }))}
                    placeholder="Guest name"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="booking-refered-by">Refered by <span className="text-destructive">*</span></Label>
                  {referedOptions.length > 0 ? (
                    <select
                      id="booking-refered-by"
                      required
                      value={bookingDraft.referedBy}
                      onChange={event => setBookingDraft(draft => ({ ...draft, referedBy: event.target.value }))}
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                    >
                      <option value="">Choose who added this row</option>
                      {referedOptions.map(option => <option key={option} value={option}>{option}</option>)}
                    </select>
                  ) : (
                    <Input
                      id="booking-refered-by"
                      required
                      value={bookingDraft.referedBy}
                      onChange={event => setBookingDraft(draft => ({ ...draft, referedBy: event.target.value }))}
                      placeholder="Name of the person adding this row"
                    />
                  )}
                </div>

                {[
                  ["totalAmount", "totalAmount", "Room Price (total amount)"],
                  ["amountPaid", "amountPaid", "Amount paid"],
                  ["pendingAmount", "pendingAmount", "Pending amount"]
                ].map(([field, draftKey, label]) => {
                  const propertyName = createFields[field];
                  if (!propertyName) return null;
                  const propertyType = schema?.properties?.[propertyName]?.type;
                  if (!["number", "rich_text"].includes(propertyType)) {
                    return (
                      <p key={field} className="text-xs text-muted-foreground">
                        {label} is managed by Notion and will not be entered here.
                      </p>
                    );
                  }
                  return (
                    <div key={field} className="space-y-2">
                      <Label htmlFor={`booking-${draftKey}`}>{label}</Label>
                      <Input
                        id={`booking-${draftKey}`}
                        type={propertyType === "number" ? "number" : "text"}
                        step={propertyType === "number" ? "any" : undefined}
                        required={draftKey === "totalAmount"}
                        value={bookingDraft[draftKey]}
                        onChange={event => setBookingDraft(draft => ({ ...draft, [draftKey]: event.target.value }))}
                      />
                    </div>
                  );
                })}

                <p className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
                  Defaults: Date today · Confirmation # Confirmed · Payment Status Inquiry · Audit Un-Audited.
                  Notes, Expenses, and Expense TAG will be left empty.
                </p>

                {error && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertTitle>Could not add booking</AlertTitle>
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <div className="flex justify-end gap-3 pt-2">
                  <Button type="button" variant="outline" onClick={() => setIsBookingFormOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={isCreatingBooking}>
                    {isCreatingBooking ? <><RefreshCw className="mr-2 h-4 w-4 animate-spin" /> Adding...</> : "Add booking"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}