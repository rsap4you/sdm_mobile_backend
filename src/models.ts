import mongoose, { Schema } from "mongoose";

export const STATUSES = [
  "received",
  "diagnosing",
  "in repair",
  "ready for pickup",
  "delivered",
];

export const PICKUP_MODES = ["pickup", "walkin"];

// Shared address shape
const A = {
  line1: String,
  line2: String,
  landmark: String,
  city: {
    type: String,
    default: "Ahmedabad",
  },
  pincode: {
    type: String,
    index: true,
  },
};

// Repair
const R = new Schema(
  {
    ticket: {
      type: String,
      unique: true,
      index: true,
    },

    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      index: true,
    },

    name: String,

    phone: {
      type: String,
      index: true,
    },

    whatsapp: String,

    email: String,

    brand: String,

    company: String,

    model: String,

    imei: {
      type: String,
      index: true,
    },

    issue: String,

    notes: String,

    // Uploaded phone photos (Cloudinary URLs, max 5)
    images: {
      type: [String],
      default: [],
    },

    // "pickup" = we collect from customer address, "walkin" = customer brings it to the shop
    pickup: {
      type: String,
      enum: PICKUP_MODES,
      default: "pickup",
    },

    // Only filled for pickup requests
    address: A,

    // Optional GPS location shared by the customer (pickup only)
    location: {
      lat: Number,
      lng: Number,
      accuracy: Number, // metres
    },

    adminNote: String,

    estimate: Number,

    status: {
      type: String,
      enum: STATUSES,
      default: "received",
    },
  },
  {
    timestamps: true,
  }
);
// Second-hand mobile
export const CONDITIONS = ["Like New", "Good", "Fair"];

const S = new Schema(
  {
    name: { type: String, required: true, trim: true },
    brand: { type: String, default: "" },
    condition: { type: String, enum: CONDITIONS, default: "Good" },
    storage: { type: String, default: "" },
    ram: { type: String, default: "" },
    colour: { type: String, default: "" },
    price: { type: Number, required: true },
    original_price: { type: Number, default: 0 },
    description: { type: String, default: "" },
    images: { type: [String], default: [] }, // Cloudinary URLs
    is_new_arrival: { type: Boolean, default: true },
    status: { type: String, enum: ["available", "sold"], default: "available" },
  },
  { timestamps: true }
);

export const SecondHand =
  mongoose.models.SecondHand || mongoose.model("SecondHand", S);
  // ================= OFFERS =================

const O = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      default: "",
    },

    discount: {
      type: String,
      default: "",
    },

    image_url: {
      type: String,
      default: "",
    },

    video_url: {
      type: String,
      default: "",
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

export const Offer =
  mongoose.models.Offer || mongoose.model("Offer", O);
  // Customer reviews (one per repair)
const RV = new Schema(
  {
    repairId: {
      type: Schema.Types.ObjectId,
      ref: "Repair",
      unique: true, // ek repair pe sirf ek review
      index: true,
    },
    ticket: String,
    name: String,
    rating: { type: Number, min: 1, max: 5, required: true },
    comment: { type: String, default: "" },
    isApproved: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Review =
  mongoose.models.Review || mongoose.model("Review", RV);
// Banner
const B = new Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      default: "",
    },

    image_url: {
      type: String,
      default: "",
    },

    video_url: {
      type: String,
      default: "",
    },

    button_text: {
      type: String,
      default: "",
    },

    button_url: {
      type: String,
      default: "",
    },

    position: {
      type: String,
      enum: ["Home", "About", "Products", "Contact"],
      default: "Home",
    },

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);
// ================= BLOGS (video links) =================
export const PLATFORMS = ["youtube", "instagram", "facebook", "other"];

const BL = new Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: "" },
    platform: { type: String, enum: PLATFORMS, default: "other" },
    url: { type: String, required: true },      // original link pasted by admin
    embed_url: { type: String, default: "" },   // iframe-safe link (auto-generated)
    thumbnail: { type: String, default: "" },   // Cloudinary upload or YouTube auto thumb
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true }
);

export const Blog = mongoose.models.Blog || mongoose.model("Blog", BL);

export const Banner =
  mongoose.models.Banner || mongoose.model("Banner", B);
// Product
const P = new Schema(
  {
    name: String,

    price: Number,

    category: String,

    image: String,

    inStock: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

// User
const U = new Schema(
  {
    name: {
      type: String,
      required: true,
    },

    email: {
      type: String,
      unique: true,
      lowercase: true,
      required: true,
    },

    phone: String,

    password: {
      type: String,
      required: true,
    },

    address: A,

    // Cloudinary profile image URL
    profileImage: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

// Contact messages
const M = new Schema(
  {
    name: String,
    email: String,
    phone: String,
    message: String,
  },
  {
    timestamps: true,
  }
);

export const Repair =
  mongoose.models.Repair || mongoose.model("Repair", R);

export const Product =
  mongoose.models.Product || mongoose.model("Product", P);

export const User =
  mongoose.models.User || mongoose.model("User", U);

export const Message =
  mongoose.models.Message || mongoose.model("Message", M);
  