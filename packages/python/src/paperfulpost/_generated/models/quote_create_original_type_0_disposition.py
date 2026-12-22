from enum import Enum

class QuoteCreateOriginalType0Disposition(str, Enum):
    DESTROY = "destroy"

    def __str__(self) -> str:
        return str(self.value)
