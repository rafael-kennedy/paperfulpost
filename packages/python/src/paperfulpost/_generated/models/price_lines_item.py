from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.price_lines_item_state import PriceLinesItemState






T = TypeVar("T", bound="PriceLinesItem")



@_attrs_define
class PriceLinesItem:
    """ 
        Attributes:
            code (str):
            quantity (int):
            unit_amount (int):
            amount (int):
            state (PriceLinesItemState):
            settles_on (str):
     """

    code: str
    quantity: int
    unit_amount: int
    amount: int
    state: PriceLinesItemState
    settles_on: str
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        code = self.code

        quantity = self.quantity

        unit_amount = self.unit_amount

        amount = self.amount

        state = self.state.value

        settles_on = self.settles_on


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "code": code,
            "quantity": quantity,
            "unit_amount": unit_amount,
            "amount": amount,
            "state": state,
            "settles_on": settles_on,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        d = dict(src_dict)
        code = d.pop("code")

        quantity = d.pop("quantity")

        unit_amount = d.pop("unit_amount")

        amount = d.pop("amount")

        state = PriceLinesItemState(d.pop("state"))




        settles_on = d.pop("settles_on")

        price_lines_item = cls(
            code=code,
            quantity=quantity,
            unit_amount=unit_amount,
            amount=amount,
            state=state,
            settles_on=settles_on,
        )


        price_lines_item.additional_properties = d
        return price_lines_item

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
