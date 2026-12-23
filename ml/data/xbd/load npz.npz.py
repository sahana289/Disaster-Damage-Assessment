import numpy as np

# Use the full path and correct filename
data = np.load(r"C:\Users\nasah\OneDrive\Desktop\DISASTER MANAGEMENT\ml\data\xbd\load npz.npz")

# See what arrays are inside
print(data.files)

# Access one array (replace 'arr_0' with the actual name from data.files)
arr = data["arr_0"]
print(arr)

