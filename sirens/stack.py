"""seznam bloků zvuku nebo vrstev obrazu"""


class Stack:
    def __init__(self):
        self.items = []

    # potomek přepíše, když prvek při vytvoření potřebuje argument
    def create(self, item_class):
        return item_class()

    # volá se po každé úpravě seznamu, potomek tu přepojí signál
    def rebuild(self):
        pass

    def add(self, item_class):
        item = self.create(item_class)
        self.items.append(item)
        self.rebuild()
        return item

    def remove(self, item):
        self.items.remove(item)
        self.rebuild()

    def clear(self):
        self.items = []
        self.rebuild()

    def toggle(self, item):
        item.enabled = not item.enabled
        self.rebuild()

    def move_up(self, item):
        position = self.items.index(item)
        if position > 0:
            self.swap(position, position - 1)

    def move_down(self, item):
        position = self.items.index(item)
        if position < len(self.items) - 1:
            self.swap(position, position + 1)

    def swap(self, first, second):
        self.items[first], self.items[second] = self.items[second], self.items[first]
        self.rebuild()
