// Shared schema options: JSON responses use "id" (not "_id") and never include "__v".
export const toJSON = {
  virtuals: true,
  versionKey: false,
  transform: (doc, ret) => {
    delete ret._id
    return ret
  },
}

export const options = { timestamps: true, toJSON, toObject: toJSON }
