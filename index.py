class Node:
    def __init__(self, key, value):
        self.key = key
        self.value = value
        self.next = None


class LinkedList:
    def __init__(self):
        self.head = None
        self.tail = None

    def append(self, key, value):
        new_node = Node(key, value)
        if self.head is None:
            self.head = new_node
            self.tail = new_node
        else:
            self.tail.next = new_node
            self.tail = new_node

    def find(self, key):
        current = self.head
        while current:
            if current.key == key:
                return current
            current = current.next
        return None

    def delete(self, key):
        current = self.head
        prev = None
        while current:
            if current.key == key:
                if prev is None:
                    self.head = current.next
                    if self.head is None:
                        self.tail = None
                else:
                    prev.next = current.next
                    if current == self.tail:
                        self.tail = prev
                return True
            prev = current
            current = current.next
        return False


class Hashtable:
    def __init__(self, capacity=10):
        if not isinstance(capacity, int) or isinstance(capacity, bool):
            raise TypeError("capacity must be an integer")
        if capacity <= 0:
            raise ValueError("capacity must be greater than zero")

        self.capacity = capacity
        self.min_capacity = capacity
        self.table = [LinkedList() for _ in range(self.capacity)]
        self.size = 0

    def hash(self, key):
        """Calculates a valid bucket index for a hashable key."""
        return hash(key) % self.capacity

    def resize(self, new_capacity):
        """Rebuilds the buckets at a new capacity without losing entries."""
        if not isinstance(new_capacity, int) or isinstance(new_capacity, bool):
            raise TypeError("capacity must be an integer")
        if new_capacity <= 0:
            raise ValueError("capacity must be greater than zero")

        new_table = [LinkedList() for _ in range(new_capacity)]
        for bucket in self.table:
            current = bucket.head
            while current:
                index = hash(current.key) % new_capacity
                new_table[index].append(current.key, current.value)
                current = current.next

        self.capacity = new_capacity
        self.table = new_table

    def add(self, key, value):
        """Adds or updates a key-value pair in the hash table."""
        index = self.hash(key)
        bucket = self.table[index]
        existing = bucket.find(key)
        if existing:
            existing.value = value
        else:
            bucket.append(key, value)
            self.size += 1
            if self.size / self.capacity > 0.75:
                self.resize(self.capacity * 2)

    def get(self, key):
        """Retrieves value associated with key, or None if not found."""
        index = self.hash(key)
        bucket = self.table[index]
        node = bucket.find(key)
        return node.value if node else None

    def __contains__(self, key):
        """Returns whether the key exists in the hash table."""
        index = self.hash(key)
        return self.table[index].find(key) is not None

    def __len__(self):
        """Returns the number of key-value pairs in the hash table."""
        return self.size

    def remove(self, key):
        """Removes a key-value pair from the hash table."""
        index = self.hash(key)
        bucket = self.table[index]
        removed = bucket.delete(key)
        if removed:
            self.size -= 1
            if self.capacity > self.min_capacity and self.size / self.capacity <= 0.25:
                self.resize(max(self.min_capacity, self.capacity // 2))
        return removed


# Alias for alternative casing
HashTable = Hashtable


if __name__ == "__main__":
    students = Hashtable()
    students.add("John", 85)
    print(students.get("John"))  # Output: 85
