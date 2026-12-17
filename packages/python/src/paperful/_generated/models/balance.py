from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.balance_currency import BalanceCurrency
from ..models.balance_object import BalanceObject
from typing import cast

if TYPE_CHECKING:
  from ..models.balance_settled import BalanceSettled





T = TypeVar("T", bound="Balance")



@_attrs_define
class Balance:
    """ 
        Attributes:
            object_ (BalanceObject):
            livemode (bool):
            currency (BalanceCurrency):
            available (int):
            refundable (int):
            settled (BalanceSettled):
     """

    object_: BalanceObject
    livemode: bool
    currency: BalanceCurrency
    available: int
    refundable: int
    settled: BalanceSettled
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.balance_settled import BalanceSettled # noqa: PLC0415
        object_ = self.object_.value

        livemode = self.livemode

        currency = self.currency.value

        available = self.available

        refundable = self.refundable

        settled = self.settled.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "object": object_,
            "livemode": livemode,
            "currency": currency,
            "available": available,
            "refundable": refundable,
            "settled": settled,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.balance_settled import BalanceSettled # noqa: PLC0415
        d = dict(src_dict)
        object_ = BalanceObject(d.pop("object"))




        livemode = d.pop("livemode")

        currency = BalanceCurrency(d.pop("currency"))




        available = d.pop("available")

        refundable = d.pop("refundable")

        settled = BalanceSettled.from_dict(d.pop("settled"))




        balance = cls(
            object_=object_,
            livemode=livemode,
            currency=currency,
            available=available,
            refundable=refundable,
            settled=settled,
        )


        balance.additional_properties = d
        return balance

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
