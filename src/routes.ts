import { Router, Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import multer from "multer";
import mongoose from "mongoose";
import { Repair, Product, User, Message, Banner,SecondHand,  Offer, Review,Blog,CONDITIONS,STATUSES } from "./models";
import cloudinary, {
  productImageStorage,
  profileImageStorage,
  repairImageStorage,
} from "./Cloudinary";

const r = Router();

// ================= HELPERS =================

const fail = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

const esc = (value: unknown) => String(value ?? "").trim().slice(0, 300);

const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ================= AHMEDABAD PINCODE =================
// ================= AHMEDABAD PINCODE =================

// Ahmedabad city: 380001 to 380063 (this range is all city)
// Outer areas (Naroda, Odhav, Vatva, Nikol, Vastral, Chandkheda...) use 382xxx codes.
// Careful: 382xxx also covers Gandhinagar, Sanand, Dholka, etc., so list these one by one.
const AMD_EXTRA = new Set<string>([
  "382210", // Sarkhej
  "382330", // Naroda, Medra, Limbadia
  "382340", // Kubernagar, Noblenagar
  "382345", // Krishnanagar, Naroda Road
  "382346",
  "382350", // Khodiyarnagar, Nikol, T B Nagar
  "382352",
  "382405", // Gyaspur, Shahwadi, Lambha
  "382410",
  "382415", // Odhav
  "382418", // Vastral
  "382424", // Chandkheda
  "382430", // Kathwada
  "382435", // Nandej
  "382440", // Vatva
  "382443", // Ramol
  "382445", // Vatva / Hathijan area
  "382470", // Kali
  "382481", // Nirnaynagar
]);

const validPin = (p: string) =>
  /^\d{6}$/.test(p) &&
  ((+p >= 380001 && +p <= 380063) || AMD_EXTRA.has(p));


// ================= ADDRESS =================
// JSON body: body.address = {...}
// multipart body: nested ya flat "address[line1]" dono handle

const addr = (body: any) => {
  const a =
    body?.address && typeof body.address === "object"
      ? body.address
      : {
          line1: body?.["address[line1]"],
          line2: body?.["address[line2]"],
          landmark: body?.["address[landmark]"],
          pincode: body?.["address[pincode]"],
        };

  const x = {
    line1: esc(a.line1),
    line2: esc(a.line2),
    landmark: esc(a.landmark),
    city: "Ahmedabad",
    pincode: esc(a.pincode),
  };

  if (x.line1.length < 5) throw fail(400, "Please enter your full address.");
  if (!validPin(x.pincode)) throw fail(400, "Sorry, we currently serve Ahmedabad pincodes only.");

  return x;
};

// ================= GPS LOCATION (optional) =================
// Handles nested object (body.location) and flat "location[lat]" keys.
// Returns undefined if missing, invalid, or clearly outside the Ahmedabad area,
// because the typed address is the main pickup location anyway.

const AMD_BOX = { minLat: 22.8, maxLat: 23.3, minLng: 72.3, maxLng: 72.9 };

const loc = (body: any) => {
  const l =
    body?.location && typeof body.location === "object"
      ? body.location
      : {
          lat: body?.["location[lat]"],
          lng: body?.["location[lng]"],
          accuracy: body?.["location[accuracy]"],
        };

  if (l.lat === undefined || l.lat === "" || l.lng === undefined || l.lng === "") return undefined;

  const lat = Number(l.lat);
  const lng = Number(l.lng);
  const acc = Number(l.accuracy);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  if (
    lat < AMD_BOX.minLat ||
    lat > AMD_BOX.maxLat ||
    lng < AMD_BOX.minLng ||
    lng > AMD_BOX.maxLng
  ) {
    return undefined;
  }

  return {
    lat,
    lng,
    accuracy: Number.isFinite(acc) && acc >= 0 ? Math.round(acc) : undefined,
  };
};

// ================= PASSWORD =================

const hash = (password: string) => {
  const salt = crypto.randomBytes(16).toString("hex");
  const key = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${key}`;
};

const check = (password: string, storedHash: string) => {
  const [salt, key] = (storedHash || ":").split(":");
  if (!salt || !key) return false;
  const calculated = crypto.scryptSync(password, salt, 64).toString("hex");
  return same(calculated, key);
};

// ================= JWT =================

const tok = (id: string) =>
  jwt.sign({ u: id }, process.env.JWT_SECRET!, { expiresIn: "30d" });

const getUid = (req: Request): string | undefined => {
  try {
    const header = req.headers.authorization || "";
    const token = header.replace(/^Bearer\s+/i, "");
    if (!token) return undefined;
    const payload = jwt.verify(token, process.env.JWT_SECRET!) as any;
    return payload.u;
  } catch {
    return undefined;
  }
};

const user = (req: any, _res: Response, next: NextFunction) => {
  const id = getUid(req);
  if (!id) return next(fail(401, "Please log in."));
  req.uid = id;
  next();
};

const admin = (req: Request, _res: Response, next: NextFunction) => {
  try {
    const header = req.headers.authorization || "";
    const token = header.replace(/^Bearer\s+/i, "");
    const payload = jwt.verify(token, process.env.JWT_SECRET!) as any;
    if (!payload.a) throw new Error();
    next();
  } catch {
    next(fail(401, "Login required."));
  }
};

const mail = /^\S+@\S+\.\S+$/;

// ================= UPLOADS =================

const imageFilter = (_req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype));
};

const upload = multer({
  storage: productImageStorage,
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: imageFilter,
});

const uploadProfile = multer({
  storage: profileImageStorage,
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: imageFilter,
});

// Repair photos: max 5 images, 5 MB each
const uploadRepair = multer({
  storage: repairImageStorage,
  limits: { fileSize: 5 * 1024 * 1024, files: 5 },
  fileFilter: (_req, file, cb) => {
    if (/^image\/(jpeg|png|webp)$/.test(file.mimetype)) return cb(null, true);
    cb(new Error("BAD_TYPE"));
  },
});

const repairImages = (req: any, res: Response, next: NextFunction) => {
  uploadRepair.array("images", 5)(req, res, (err: any) => {
    if (!err) return next();
    const msg =
      err.code === "LIMIT_FILE_SIZE"
        ? "Each image must be under 5 MB."
        : err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT"
        ? "Maximum 5 images allowed."
        : err.message === "BAD_TYPE"
        ? "Only JPG, PNG or WebP images are allowed."
        : "Image upload failed.";
    next(fail(400, msg));
  });
};

// ================= RATE LIMIT =================

const strict = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 });

// ================= PUBLIC: CREATE REPAIR =================

r.post("/repairs", strict, repairImages, async (req: any, res) => {
  const files = (req.files || []) as any[];
  const urls = files.map((f) => f.path);

  try {
    const b = req.body || {};

    if (!esc(b.name) || !/^\d{10}$/.test(b.phone || "") || !esc(b.issue)) {
      throw fail(400, "Enter name, a 10-digit phone number and the issue.");
    }

    // pickup (we collect) or walkin (customer brings it). Default = pickup.
    const pickup = esc(b.pickup) === "walkin" ? "walkin" : "pickup";

    // Address is required (and validated) only for pickup
    const address = pickup === "pickup" ? addr(b) : undefined;
    const location = pickup === "pickup" ? loc(b) : undefined;

    const imei = esc(b.imei).replace(/[\s-]/g, "");
    if (imei && !/^\d{15}$/.test(imei)) throw fail(400, "IMEI must be 15 digits.");

    if (!esc(b.brand) || !esc(b.model)) {
      throw fail(400, "Enter the phone brand and model number.");
    }

    const whatsapp = esc(b.whatsapp).replace(/[\s-]/g, "");
    const email = esc(b.email).toLowerCase();

    if (whatsapp && !/^\d{10}$/.test(whatsapp)) {
      throw fail(400, "WhatsApp number must be 10 digits.");
    }
    if (email && !mail.test(email)) throw fail(400, "Enter a valid email address.");

    const ticket =
      "SDM-" + crypto.randomBytes(3).toString("hex").slice(0, 5).toUpperCase();

    await Repair.create({
      ticket,
      userId: getUid(req),
      name: esc(b.name),
      phone: b.phone,
      whatsapp,
      email,
      brand: esc(b.brand),
      company: esc(b.company),
      model: esc(b.model),
      imei,
      issue: esc(b.issue),
      notes: esc(b.notes),
      images: urls,
      pickup,
      address,
      location,
    });

    res.json({ ticket });
  } catch (e) {
    // Validation fail hui to Cloudinary se uploaded images hata do
    await Promise.all(
      files.map((f) => cloudinary.uploader.destroy(f.filename).catch(() => {}))
    );
    throw e;
  }
});

// ================= BLOGS =================
// Replace the whole existing "BLOGS" block in routes.ts with this one.
// (From "// ================= BLOGS =================" down to the
//  r.delete("/admin/blogs/:id" ...) route.)

// Detect platform + build a safe embed URL from a pasted link
const parseVideo = (raw: string) => {
  let u: URL;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    throw fail(400, "Enter a valid link.");
  }
  if (!/^https?:$/.test(u.protocol)) throw fail(400, "Enter a valid link.");

  const host = u.hostname.replace(/^(www|m)\./, "");
  const url = u.toString();

  // YouTube: watch?v= / youtu.be / shorts / embed / live
  if (host === "youtu.be" || host.endsWith("youtube.com")) {
    let id = "";
    if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
    else if (u.pathname === "/watch") id = u.searchParams.get("v") || "";
    else id = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})/)?.[1] || "";

    if (!/^[\w-]{11}$/.test(id)) throw fail(400, "Invalid YouTube link.");
    return {
      platform: "youtube",
      url,
      embed_url: `https://www.youtube.com/embed/${id}`,
      thumbnail: `https://img.youtube.com/vi/${id}/hqdefault.jpg`,
    };
  }

  // Instagram: /p/CODE, /reel/CODE, /tv/CODE
  if (host.endsWith("instagram.com")) {
    const m = u.pathname.match(/\/(p|reel|reels|tv)\/([\w-]+)/);
    if (!m) throw fail(400, "Invalid Instagram link.");
    const kind = m[1] === "reels" ? "reel" : m[1];
    return {
      platform: "instagram",
      // Clean link: tracking parts like ?avpt=... are removed
      url: `https://www.instagram.com/${kind}/${m[2]}/`,
      embed_url: `https://www.instagram.com/${kind}/${m[2]}/embed`,
      thumbnail: "",
    };
  }

  // Facebook: any public video/reel/post link, fb.watch
  if (host.endsWith("facebook.com") || host === "fb.watch") {
    return {
      platform: "facebook",
      url,
      embed_url: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(
        url
      )}&show_text=false`,
      thumbnail: "",
    };
  }

  // Anything else: just keep the link (shown as a "Watch" button)
  return { platform: "other", url, embed_url: "", thumbnail: "" };
};

// ---------- AUTO THUMBNAIL (Instagram / Facebook) ----------
// Best effort. Reads a public preview image and saves a permanent copy on
// Cloudinary (Instagram / Facebook image links expire in a few days).
// Returns "" when anything fails. Needs Node 18+.
// Only call it with values returned by parseVideo(), so the host is always
// instagram.com / facebook.com / fb.watch.

const FB_UA = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const getHtml = async (u: string, ua: string) => {
  const resp = await fetch(u, {
    headers: { "User-Agent": ua, "Accept-Language": "en" },
    redirect: "follow",
    signal: AbortSignal.timeout(7000),
  });
  console.log("[thumb]", resp.status, u);
  return resp.ok ? (await resp.text()).slice(0, 400000) : "";
};

const ogImage = (html: string) => {
  const tag =
    html.match(/<meta[^>]+property=["']og:image["'][^>]*>/i)?.[0] ||
    html.match(/<meta[^>]+content=["'][^"']+["'][^>]+property=["']og:image["'][^>]*>/i)?.[0];
  return tag?.match(/content=["']([^"']+)["']/i)?.[1] || "";
};

// Instagram embed page usually has the cover image in a public <img>
const embedImage = (html: string) => {
  const tag = html.match(
    /<img[^>]+class=["'][^"']*EmbeddedMediaImage[^"']*["'][^>]*>/i
  )?.[0];
  return tag?.match(/src=["']([^"']+)["']/i)?.[1] || "";
};

const autoThumb = async (pageUrl: string, embedUrl = ""): Promise<string> => {
  try {
    // 1) og:image from the normal page
    let src = ogImage(await getHtml(pageUrl, FB_UA));

    // 2) Instagram fallback: the "captioned" embed page
    if (!src && /instagram\.com/.test(embedUrl)) {
      const html = await getHtml(
        embedUrl.replace(/\/embed\/?$/, "/embed/captioned/"),
        BROWSER_UA
      );
      src = embedImage(html) || ogImage(html);
    }

    src = src.replace(/&amp;/g, "&");
    console.log("[thumb] image found:", !!src);
    if (!/^https:\/\//i.test(src)) return "";

    const up = await cloudinary.uploader.upload(src, { folder: "blogs" });
    return up.secure_url || "";
  } catch (e: any) {
    console.log("[thumb] failed:", e?.message);
    return "";
  }
};

// PUBLIC: active blogs
r.get("/blogs", async (_req, res) => {
  const blogs = await Blog.find({ isActive: true }).sort({ createdAt: -1 }).lean();
  res.json(blogs);
});

// ADMIN: all blogs
r.get("/admin/blogs", admin, async (_req, res) => {
  const blogs = await Blog.find().sort({ createdAt: -1 }).lean();
  res.json(blogs);
});

// ADMIN: add
r.post("/admin/blogs", admin, upload.single("thumbnail"), async (req, res) => {
  const b = req.body || {};
  if (!esc(b.title)) throw fail(400, "Blog title is required.");

  const v = parseVideo(b.url);
  const uploaded = (req.file as any)?.path || "";

  // No manual thumbnail and none from YouTube: try to fetch one automatically
  let auto = "";
  if (!uploaded && !v.thumbnail && v.platform !== "other") {
    auto = await autoThumb(v.url, v.embed_url);
  }

  const blog = await Blog.create({
    title: esc(b.title),
    description: String(b.description || "").trim().slice(0, 1500),
    ...v,
    thumbnail: uploaded || v.thumbnail || auto, // manual upload always wins
    isActive: b.isActive === undefined ? true : b.isActive === true || b.isActive === "true",
  });

  res.status(201).json(blog);
});

// ADMIN: edit / hide-show
r.patch("/admin/blogs/:id", admin, upload.single("thumbnail"), async (req: any, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, "Blog not found.");
  const blog: any = await Blog.findById(req.params.id);
  if (!blog) throw fail(404, "Blog not found.");

  const b = req.body || {};
  const update: any = {};

  if (b.title !== undefined) {
    if (!esc(b.title)) throw fail(400, "Blog title is required.");
    update.title = esc(b.title);
  }
  if (b.description !== undefined)
    update.description = String(b.description).trim().slice(0, 1500);
  if (b.isActive !== undefined)
    update.isActive = b.isActive === true || b.isActive === "true";

  // Link changed -> re-detect platform and embed
  const urlChanged = b.url !== undefined && String(b.url).trim() !== blog.url;
  if (urlChanged) {
    Object.assign(update, parseVideo(b.url));
  }

  if (req.file) {
    // Manual upload always wins
    update.thumbnail = req.file.path;
  } else {
    // Still no thumbnail on an Instagram / Facebook blog: try again.
    // So pressing "Update blog" is enough to retry the auto fetch.
    const platform = update.platform || blog.platform;
    const current = urlChanged ? update.thumbnail : blog.thumbnail;

    if (!current && (platform === "instagram" || platform === "facebook")) {
      const t = await autoThumb(
        update.url || blog.url,
        update.embed_url || blog.embed_url
      );
      if (t) update.thumbnail = t;
    }
  }

  const updated = await Blog.findByIdAndUpdate(
    req.params.id,
    { $set: update },
    { new: true, runValidators: true }
  );
  res.json(updated);
});

// ADMIN: delete
r.delete("/admin/blogs/:id", admin, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, "Blog not found.");
  await Blog.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});
// ================= REVIEWS =================

// Customer: review submit (ticket + phone se verify, sirf delivered pe)
r.post("/repairs/review", strict, async (req, res) => {
  const b = req.body || {};

  const repair: any = await Repair.findOne({
    ticket: esc(b.ticket).toUpperCase(),
    phone: esc(b.phone),
  });
  if (!repair) throw fail(404, "No repair found. Check the ticket and phone number.");

  if (repair.status !== "delivered") {
    throw fail(400, "You can leave a review once your device is delivered.");
  }

  const rating = Number(b.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw fail(400, "Please select a rating from 1 to 5 stars.");
  }

  if (await Review.findOne({ repairId: repair._id })) {
    throw fail(409, "You have already reviewed this repair.");
  }

  try {
    await Review.create({
      repairId: repair._id,
      ticket: repair.ticket,
      name: esc(repair.name).split(" ")[0], // sirf first name public dikhega
      rating,
      comment: String(b.comment || "").trim().slice(0, 600),
    });
  } catch (e: any) {
    if (e?.code === 11000) throw fail(409, "You have already reviewed this repair.");
    throw e;
  }

  res.json({ ok: true });
});

r.get("/reviews", async (_req, res) => {
  const filter = { isApproved: true, rating: { $gt: 3 } };

  const [stats, reviews] = await Promise.all([
    Review.aggregate([
      { $match: filter },
      { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
    ]),
    Review.find(filter)
      .sort({ createdAt: -1 })
      .limit(6)
      .select("name rating comment createdAt")
      .lean(),
  ]);

  const s = stats[0];
  res.json({
    avg: s ? Math.round(s.avg * 10) / 10 : 0,
    count: s?.count || 0,
    reviews,
  });
});

// Admin: sab reviews dekhna / delete karna
r.get("/admin/reviews", admin, async (_req, res) => {
  const reviews = await Review.find().sort({ createdAt: -1 }).limit(200).lean();
  res.json(reviews);
});

r.delete("/admin/reviews/:id", admin, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, "Review not found.");
  await Review.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});
// ================= BANNERS =================

// ADMIN: GET ALL BANNERS
r.get("/admin/banners", admin, async (_req, res) => {
  const banners = await Banner.find()
    .sort({ createdAt: -1 })
    .lean();

  res.json(banners);
});

// ADMIN: ADD BANNER
r.post(
  "/admin/banners",
  admin,
  upload.single("image"),
  async (req, res) => {
    const b = req.body || {};

    const imageUrl = String(b.image_url || "").trim();
    const videoUrl = String(b.video_url || "").trim();
    const uploadedImage = (req.file as any)?.path || "";

    if (!String(b.title || "").trim()) {
      throw fail(400, "Banner title is required.");
    }

    if (!imageUrl && !videoUrl && !uploadedImage) {
      throw fail(400, "Please upload an image or enter a URL.");
    }

    const banner = await Banner.create({
      title: String(b.title).trim(),
      description: String(b.description || "").trim(),
      image_url: uploadedImage || imageUrl,
      video_url: videoUrl,
      button_text: String(b.button_text || "").trim(),
      button_url: String(b.button_url || "").trim(),
      position: b.position || "Home",
      isActive: true,
    });

    res.json(banner);
  }
);


// ADMIN: UPDATE BANNER
r.patch(
  "/admin/banners/:id",
  admin,
  upload.single("image"),
  async (req: any, res) => {
    const banner = await Banner.findById(req.params.id);

    if (!banner) throw fail(404, "Banner not found.");

    const b = req.body || {};
    const update: any = {};

    if (b.title !== undefined) {
      if (!String(b.title).trim()) {
        throw fail(400, "Banner title is required.");
      }
      update.title = String(b.title).trim();
    }

    if (b.description !== undefined)
      update.description = String(b.description).trim();

    if (b.video_url !== undefined)
      update.video_url = String(b.video_url).trim();

    if (b.button_text !== undefined)
      update.button_text = String(b.button_text).trim();

    if (b.button_url !== undefined)
      update.button_url = String(b.button_url).trim();

    if (b.position !== undefined)
      update.position = String(b.position).trim();

    if (b.isActive !== undefined)
      update.isActive = b.isActive === true || b.isActive === "true";

    // New uploaded image
    if (req.file) {
      update.image_url = req.file.path;
    } 
    // Image URL changed manually
    else if (b.image_url !== undefined) {
      update.image_url = String(b.image_url).trim();
    }

    const updated = await Banner.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true, runValidators: true }
    );

    res.json(updated);
  }
);


// ADMIN: DELETE BANNER
r.delete("/admin/banners/:id", admin, async (req, res) => {
  const banner = await Banner.findByIdAndDelete(req.params.id);

  if (!banner) throw fail(404, "Banner not found.");

  res.json({ ok: true });
});

// PUBLIC: GET ACTIVE BANNERS
r.get("/banners", async (req, res) => {
  const filter: any = { isActive: true };

  if (req.query.position) {
    filter.position = req.query.position;
  }

  const banners = await Banner.find(filter)
    .sort({ createdAt: -1 })
    .lean();

  res.json(banners);
});


// ================= OFFERS API =================

// ADMIN: GET ALL OFFERS
r.get("/admin/offers", admin, async (_req, res) => {
  const offers = await Offer.find()
    .sort({ createdAt: -1 })
    .lean();

  res.json(offers);
});

// ADMIN: ADD OFFER
r.post(
  "/admin/offers",
  admin,
  upload.single("image"),
  async (req, res) => {
    const b = req.body || {};

    const imageUrl = String(b.image_url || "").trim();
    const videoUrl = String(b.video_url || "").trim();
    const uploadedImage = (req.file as any)?.path || "";

    if (!String(b.title || "").trim()) {
      throw fail(400, "Offer title is required.");
    }

    if (!imageUrl && !videoUrl && !uploadedImage) {
      throw fail(400, "Please upload an image or enter a URL.");
    }

    const offer = await Offer.create({
      title: String(b.title).trim(),
      description: String(b.description || "").trim(),
      discount: String(b.discount || "").trim(),
      image_url: uploadedImage || imageUrl,
      video_url: videoUrl,
      isActive: true,
    });

    res.status(201).json(offer);
  }
);

// ADMIN: UPDATE OFFER
r.patch(
  "/admin/offers/:id",
  admin,
  upload.single("image"),
  async (req: any, res) => {
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw fail(404, "Offer not found.");
    }

    const offer = await Offer.findById(req.params.id);

    if (!offer) {
      throw fail(404, "Offer not found.");
    }

    const b = req.body || {};
    const update: any = {};

    if (b.title !== undefined) {
      if (!String(b.title).trim()) {
        throw fail(400, "Offer title is required.");
      }
      update.title = String(b.title).trim();
    }

    if (b.description !== undefined) {
      update.description = String(b.description).trim();
    }

    if (b.discount !== undefined) {
      update.discount = String(b.discount).trim();
    }

    if (b.video_url !== undefined) {
      update.video_url = String(b.video_url).trim();
    }

    if (b.isActive !== undefined) {
      update.isActive =
        b.isActive === true || b.isActive === "true";
    }

    if (req.file) {
      update.image_url = req.file.path;
    } else if (b.image_url !== undefined) {
      update.image_url = String(b.image_url).trim();
    }

    const updated = await Offer.findByIdAndUpdate(
      req.params.id,
      { $set: update },
      { new: true, runValidators: true }
    );

    res.json(updated);
  }
);

// ADMIN: DELETE OFFER
r.delete("/admin/offers/:id", admin, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    throw fail(404, "Offer not found.");
  }

  const offer = await Offer.findByIdAndDelete(req.params.id);

  if (!offer) {
    throw fail(404, "Offer not found.");
  }

  res.json({
    success: true,
    message: "Offer deleted successfully.",
  });
});

// PUBLIC: GET ACTIVE OFFERS
r.get("/offers", async (_req, res) => {
  const offers = await Offer.find({ isActive: true })
    .sort({ createdAt: -1 })
    .lean();

  res.json(offers);
});

// ================= TRACK REPAIR =================

r.get("/repairs", strict, async (req, res) => {
  const x: any = await Repair.findOne({
    ticket: esc(req.query.ticket).toUpperCase(),
    phone: esc(req.query.phone),
  }).lean();

  if (!x) throw fail(404, "No repair found. Check the ticket and phone number.");

  // Delivered repair ka purana review (agar hai) bhi bhejo
  const review: any =
    x.status === "delivered"
      ? await Review.findOne({ repairId: x._id }).select("rating comment").lean()
      : null;

  res.json({
    ticket: x.ticket,
    brand: x.brand,
    model: x.model,
    issue: x.issue,
    status: x.status,
    estimate: x.estimate,
    review: review ? { rating: review.rating, comment: review.comment } : null,
  });
});

// ================= PRODUCTS =================

  
r.get("/products", async (_req, res) => {
  const products = await Product.find({ inStock: true }).sort({ createdAt: -1 }).lean();
  res.json(products);
});

// NEW: single product (accessories detail page isse data lega)
r.get("/products/:id", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, "Product not found.");
  const product = await Product.findById(req.params.id).lean();
  if (!product) throw fail(404, "Product not found.");
  res.json(product);
});


// ================= AUTH =================

const userOut = (u: any) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  phone: u.phone,
  address: u.address,
  profileImage: u.profileImage || "",
});

r.post("/auth/signup", strict, async (req, res) => {
  const b = req.body || {};
  const email = esc(b.email).toLowerCase();

  if (
    !esc(b.name) ||
    !mail.test(email) ||
    !/^\d{10}$/.test(b.phone || "") ||
    String(b.password || "").length < 8
  ) {
    throw fail(
      400,
      "Enter your name, valid email, 10-digit phone and password of 8 or more characters."
    );
  }

  const address = addr(b);

  if (await User.findOne({ email })) {
    throw fail(409, "This email is already registered. Please log in.");
  }
  const u: any = await User.create({
    name: esc(b.name),
    email,
    phone: b.phone,
    password: hash(String(b.password)),
    address,
    profileImage: "",
  });

  res.json({ token: tok(String(u._id)), user: userOut(u) });
});

r.post("/auth/login", strict, async (req, res) => {
  const u: any = await User.findOne({ email: esc(req.body?.email).toLowerCase() });

  if (!u || !check(String(req.body?.password || ""), u.password)) {
    throw fail(401, "Wrong email or password.");
  }

  res.json({ token: tok(String(u._id)), user: userOut(u) });
});

r.get("/auth/me", user, async (req: any, res) => {
  const u: any = await User.findById(req.uid).lean();
  if (!u) throw fail(401, "Please log in.");
  res.json(userOut(u));
});

r.post("/auth/profile-image", user, uploadProfile.single("image"), async (req: any, res) => {
  if (!req.file) throw fail(400, "No image uploaded.");

  const updatedUser: any = await User.findByIdAndUpdate(
    req.uid,
    { profileImage: req.file.path },
    { new: true }
  ).lean();

  if (!updatedUser) throw fail(404, "User not found.");

  res.json({
    success: true,
    message: "Profile image uploaded successfully.",
    profileImage: updatedUser.profileImage,
  });
});

r.patch("/auth/address", user, async (req: any, res) => {
  const address = addr(req.body);
  const u: any = await User.findByIdAndUpdate(req.uid, { address }, { new: true }).lean();
  if (!u) throw fail(401, "Please log in.");
  res.json({ address: u.address });
});

r.get("/my/repairs", user, async (req: any, res) => {
  const repairs = await Repair.find({ userId: req.uid })
    .sort({ createdAt: -1 })
    .select("-adminNote -userId")
    .lean();
  res.json(repairs);
});

// ================= CONTACT =================

r.post("/contact", strict, async (req, res) => {
  const b = req.body || {};
  const email = esc(b.email);
  const phone = esc(b.phone);

  if (!esc(b.name) || !esc(b.message) || (!mail.test(email) && !/^\d{10}$/.test(phone))) {
    throw fail(400, "Enter your name, message and email or phone.");
  }

  await Message.create({
    name: esc(b.name),
    email,
    phone,
    message: String(b.message).trim().slice(0, 1500),
  });

  res.json({ ok: true });
});

// Profile edit: sirf name aur address. Email aur phone yahan accept hi nahi hote.
r.patch("/auth/profile", user, async (req: any, res) => {
  const b = req.body || {};
  const update: any = {};

  if (b.name !== undefined) {
    const name = esc(b.name);
    if (name.length < 2) throw fail(400, "Enter your name.");
    update.name = name;
  }

  if (b.address !== undefined) update.address = addr(b); // pincode bhi validate hota hai

  if (!Object.keys(update).length) throw fail(400, "Nothing to update.");

  const u: any = await User.findByIdAndUpdate(req.uid, update, { new: true }).lean();
  if (!u) throw fail(401, "Please log in.");
  res.json(userOut(u));
});

// Password change (purana password chahiye)
r.patch("/auth/password", strict, user, async (req: any, res) => {
  const { currentPassword, newPassword } = req.body || {};

  if (String(newPassword || "").length < 8) {
    throw fail(400, "New password must be 8 or more characters.");
  }

  const u: any = await User.findById(req.uid);
  if (!u) throw fail(401, "Please log in.");

  if (!check(String(currentPassword || ""), u.password)) {
    throw fail(401, "Current password is wrong.");
  }

  u.password = hash(String(newPassword));
  await u.save();
  res.json({ ok: true });
});
// ================= second-hand-mobiles MOBILES =================

// MongoDB ka _id frontend ko "id" ke naam se do
const phoneOut = (x: any) => ({ ...x, id: String(x._id) });

const phoneData = (b: any) => {
  const name = esc(b.name);
  const price = Number(b.price);
  if (!name || !Number.isFinite(price) || price < 0) {
    throw fail(400, "Name and price are required.");
  }

  const condition = esc(b.condition);

  return {
    name,
    brand: esc(b.brand),
    condition: CONDITIONS.includes(condition) ? condition : "Good",
    storage: esc(b.storage),
    ram: esc(b.ram),
    colour: esc(b.colour),
    price,
    original_price: Number(b.original_price) || 0,
    description: String(b.description || "").trim().slice(0, 1500),
    is_new_arrival: b.is_new_arrival === true || b.is_new_arrival === "true",
  };
};

// PUBLIC: list (sold wale bhi dikhane hain to filter hata do)
r.get("/second-hand-mobiles", async (_req, res) => {
  const phones = await SecondHand.find({ status: "available" })
    .sort({ createdAt: -1 })
    .lean();
  res.json(phones.map(phoneOut));
});

// PUBLIC: single phone
r.get("/second-hand-mobiles/:id", async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, "Phone not found.");
  const phone = await SecondHand.findById(req.params.id).lean();
  if (!phone) throw fail(404, "Phone not found.");
  res.json(phoneOut(phone));
});

// ADMIN: list (sold + available dono)
r.get("/admin/second-hand-mobiles", admin, async (_req, res) => {
  const phones = await SecondHand.find().sort({ createdAt: -1 }).lean();
  res.json(phones.map(phoneOut));
});

// ADMIN: add (max 5 images)
r.post("/admin/second-hand-mobiles", admin, upload.array("images", 5), async (req, res) => {
  const files = (req.files || []) as any[];
  const phone = await SecondHand.create({
    ...phoneData(req.body || {}),
    images: files.map((f) => f.path),
  });
  res.json(phoneOut(phone.toObject()));
});

// ADMIN: edit / mark sold

// ================= ADMIN: EDIT / MARK SOLD =================

r.patch(
  "/admin/second-hand-mobiles/:id",
  admin,
  upload.array("images", 5),
  async (req: any, res) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        throw fail(404, "Phone not found.");
      }

      const phone = await SecondHand.findById(req.params.id);

      if (!phone) {
        throw fail(404, "Phone not found.");
      }

      const b = req.body || {};
      const files = (req.files || []) as any[];

      const update: any = {};

      // Update phone details
      if (b.name !== undefined) {
        const name = esc(b.name);

        if (!name) {
          throw fail(400, "Phone name is required.");
        }

        update.name = name;
      }

      if (b.brand !== undefined) {
        update.brand = esc(b.brand);
      }

      if (b.condition !== undefined) {
        if (!CONDITIONS.includes(b.condition)) {
          throw fail(400, "Invalid phone condition.");
        }

        update.condition = b.condition;
      }

      if (b.storage !== undefined) {
        update.storage = esc(b.storage);
      }

      if (b.ram !== undefined) {
        update.ram = esc(b.ram);
      }

      if (b.colour !== undefined) {
        update.colour = esc(b.colour);
      }

      // IMPORTANT: Update price independently of name
      if (b.price !== undefined) {
        const price = Number(b.price);

        if (b.price === "" || !Number.isFinite(price) || price < 0) {
          throw fail(400, "Enter a valid price.");
        }

        update.price = price;
      }

      if (b.original_price !== undefined) {
        const originalPrice = Number(b.original_price);

        if (!Number.isFinite(originalPrice) || originalPrice < 0) {
          throw fail(400, "Enter a valid original price.");
        }

        update.original_price = originalPrice;
      }

      if (b.description !== undefined) {
        update.description = String(b.description)
          .trim()
          .slice(0, 1500);
      }

      if (b.is_new_arrival !== undefined) {
        update.is_new_arrival =
          b.is_new_arrival === true ||
          b.is_new_arrival === "true";
      }

      // Available / Sold status
      if (b.status !== undefined) {
        if (!["available", "sold"].includes(b.status)) {
          throw fail(400, "Invalid status.");
        }

        update.status = b.status;
      }

      // Existing images + newly uploaded images
      let existingImages: string[] = phone.images || [];

      if (b.existing_images !== undefined) {
        try {
          existingImages = JSON.parse(b.existing_images);

          if (
            !Array.isArray(existingImages) ||
            !existingImages.every((img) => typeof img === "string")
          ) {
            throw new Error("Invalid images");
          }
        } catch {
          throw fail(400, "Invalid existing images data.");
        }
      }

      const newImages = files.map((file) => file.path);

      const allImages = [...existingImages, ...newImages];

      if (allImages.length > 5) {
        throw fail(400, "Maximum 5 images allowed.");
      }

      if (
        b.existing_images !== undefined ||
        files.length > 0
      ) {
        update.images = allImages;
      }

      const updatedPhone = await SecondHand.findByIdAndUpdate(
        req.params.id,
        { $set: update },
        {
          new: true,
          runValidators: true,
        }
      ).lean();

      if (!updatedPhone) {
        throw fail(404, "Phone not found.");
      }

      res.status(200).json({
        success: true,
        message: "Phone updated successfully.",
        data: phoneOut(updatedPhone),
      });
    } catch (error: any) {
      // Clean up newly uploaded images if the update fails
      if (error.status || error.name === "ValidationError") {
        const files = (req.files || []) as any[];

        await Promise.all(
          files.map((file) =>
            cloudinary.uploader.destroy(file.filename).catch(() => null)
          )
        );
      }

      throw error;
    }
  }
);


// ADMIN: delete
r.delete("/admin/second-hand-mobiles/:id", admin, async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) throw fail(404, "Phone not found.");
  await SecondHand.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});
// ================= ADMIN =================

r.post("/admin/login", strict, (req, res) => {
  if (!same(String(req.body?.password || ""), process.env.ADMIN_PASSWORD || "\0")) {
    throw fail(401, "Wrong password.");
  }
  res.json({
    token: jwt.sign({ a: 1 }, process.env.JWT_SECRET!, { expiresIn: "7d" }),
  });
});

r.get("/admin/dashboard", admin, async (_req, res) => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);

  const [by, today, products] = await Promise.all([
    Repair.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
    Repair.countDocuments({ createdAt: { $gte: start } }),
    Product.countDocuments(),
  ]);

  res.json({
    today,
    products,
    byStatus: Object.fromEntries(
      STATUSES.map((s) => [s, by.find((b: any) => b._id === s)?.n || 0])
    ),
  });
});

r.get("/admin/users", admin, async (req, res) => {
  const q = esc(req.query.q);
  const filter: any = {};

  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ name: rx }, { email: rx }, { phone: rx }, { "address.pincode": rx }];
  }

  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).limit(200).select("-password").lean(),
    User.countDocuments(),
  ]);

  res.json({ total, users });
});

r.get("/admin/repairs", admin, async (req, res) => {
  const q = esc(req.query.q);
  const status = esc(req.query.status);
  const filter: any = {};

  if (status) filter.status = status;

  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [
      { ticket: rx },
      { name: rx },
      { phone: rx },
      { whatsapp: rx },
      { email: rx },
      { model: rx },
      { imei: rx },
      { "address.pincode": rx },
    ];
  }

  const repairs = await Repair.find(filter).sort({ createdAt: -1 }).limit(200).lean();

  // Add a ready-to-open Google Maps link for pickup repairs that have GPS
  res.json(
    repairs.map((x: any) => ({
      ...x,
      mapUrl: x.location?.lat
        ? `https://www.google.com/maps?q=${x.location.lat},${x.location.lng}`
        : "",
    }))
  );
});

r.patch("/admin/repairs/:id", admin, async (req, res) => {
  const { status, estimate, adminNote } = req.body || {};
  const update: any = {};

  if (status !== undefined) {
    if (!STATUSES.includes(status)) throw fail(400, "Invalid status.");
    update.status = status;
  }
  if (estimate !== undefined) update.estimate = Number(estimate) || 0;
  if (adminNote !== undefined) update.adminNote = esc(adminNote);

  const repair = await Repair.findByIdAndUpdate(req.params.id, update, { new: true });
  res.json(repair);
});

r.delete("/admin/repairs/:id", admin, async (req, res) => {
  await Repair.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});

r.get("/admin/products", admin, async (_req, res) => {
  const products = await Product.find().sort({ createdAt: -1 }).lean();
  res.json(products);
});

r.post("/admin/products", admin, upload.single("image"), async (req, res) => {
  const b = req.body || {};

  if (!esc(b.name) || b.price === "" || !(Number(b.price) >= 0)) {
    throw fail(400, "Name and price are required.");
  }

  const product = await Product.create({
    name: esc(b.name),
    price: Number(b.price),
    category: esc(b.category),
    image: (req.file as any)?.path || "",
  });

  res.json(product);
});

r.patch("/admin/products/:id", admin, async (req, res) => {
  const product = await Product.findByIdAndUpdate(
    req.params.id,
    { inStock: !!req.body?.inStock },
    { new: true }
  );
  res.json(product);
});

r.delete("/admin/products/:id", admin, async (req, res) => {
  await Product.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});

r.get("/admin/messages", admin, async (_req, res) => {
  const messages = await Message.find().sort({ createdAt: -1 }).limit(200).lean();
  res.json(messages);
});

r.delete("/admin/messages/:id", admin, async (req, res) => {
  await Message.findByIdAndDelete(req.params.id);
  res.json({ ok: true });
});

export default r;