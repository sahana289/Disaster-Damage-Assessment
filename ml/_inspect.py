import numpy as np
from datasets import load_dataset

ds = load_dataset("kshitijrajsharma/xview2-xbd", streaming=True)
it = iter(ds["train"])
sizes, masks = set(), {}
needed = 4
example = None
for row in it:
    for key in ("t1_image", "t1_mask"):
        arr = np.asarray(row[key])
        sizes.add(arr.shape)
    numpix = {
        "t1_image": np.asarray(row["t1_image"]),
        "t2_image": np.asarray(row["t2_image"]),
        "t1_mask": np.asarray(row["t1_mask"]),
        "t2_mask": np.asarray(row["t2_mask"]),
    }
    m = numpix["t2_mask"]
    vals, counts = np.unique(m, return_counts=True)
    masks[str(vals.tolist())] = masks.get(str(vals.tolist()), 0) + 1
    if example is None:
        example = {k: v.shape for k, v in numpix.items()}
        example["name"] = row["image_name"]
    needed -= 1
    if needed <= 0:
        break

print("image/mask shapes seen:", sorted(sizes))
print("example:", example)
print("unique-values-in-t2_mask across samples:", masks)